import { z } from "zod";
import { mitAdmin } from "./fiskaly-einrichten.ts";
import { angemeldet, FiskalyAbgelehntError, type FiskalyZugang, fiskalyAnfrage, mitAnmeldung, rohAnfrage } from "./fiskaly-http.ts";
import { type TseEnde, TseError, type TseExport, type TseInhalt, type TseStand, type TseStart, type TseVerbindung, type TseVorgang } from "./schnittstelle.ts";
import { zertifikatBis } from "./zertifikat.ts";

/*
 * TSE in der Cloud: fiskaly SIGN DE V2. Die Kasse schickt den Datensatz fertig (`raw`), damit auf dem Beleg genau das
 * steht, was signiert ist. Die Kennung der Transaktion vergibt der Server: Eine wiederholte Anfrage legt keine zweite an, und
 * aus dem Browser kommt nichts bei fiskaly an.
 */

const sekunden = z.number().int().positive();
const transaktionSchema = z.object({
  number: z.number().int().positive(),
  state: z.enum(["ACTIVE", "CANCELLED", "FINISHED"]),
  latest_revision: z.number().int().catch(1),
  time_start: sekunden,
  time_end: sekunden.optional(),
  client_serial_number: z.string(),
  signature: z.object({ value: z.string().min(1), algorithm: z.string().min(1), counter: z.coerce.number().int().nonnegative() }),
  schema: z.object({ raw: z.object({ process_type: z.string(), process_data: z.string() }).optional() }).optional(),
});

const zeit = (s: number) => new Date(s * 1000);

function gelesen(antwort: unknown, { seriennummer }: TseVorgang) {
  const ergebnis = transaktionSchema.safeParse(antwort);
  if (!ergebnis.success) throw new TseError("fiskaly hat zum Vorgang etwas Unerwartetes geantwortet.");
  if (ergebnis.data.client_serial_number !== seriennummer)
    throw new TseError("fiskaly kennt diese Kasse unter einer anderen Seriennummer.", { abgelehnt: true });
  return ergebnis.data;
}

type Transaktion = z.output<typeof transaktionSchema>;
type Auftrag = { state: "ACTIVE" } | { state: "FINISHED"; schema: { raw: { process_type: string; process_data: string } } };

const ENDE_UNMOEGLICH = new Set(["E_TX_NOT_FOUND", "E_TX_UPSERT"]);
const VON_ANDEREN = { ACTIVE: "geändert", CANCELLED: "abgebrochen", FINISHED: "beendet" } as const;

/** Ob fiskaly genau das gespeichert hat, was die Kasse schickt. Nennt es die Daten nicht, entscheidet danach die Signatur */
function wieGeschickt({ state, schema }: Transaktion, auftrag: Auftrag): boolean {
  if (state !== auftrag.state || auftrag.state === "ACTIVE" || !schema) return state === auftrag.state;
  return schema.raw?.process_type === auftrag.schema.raw.process_type && schema.raw.process_data === auftrag.schema.raw.process_data;
}

const alsBase64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

const EXPORT_WARTEN = 5_500;
const EXPORT_GRENZE = 15 * 60_000;
const pause = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));

const tssSchema = z.object({
  state: z.string(),
  serial_number: z.string(),
  public_key: z.string().min(1),
  certificate: z.string().catch(""),
  signature_algorithm: z.string().min(1),
  signature_timestamp_format: z.string().min(1),
  signature_counter: z.coerce.number().int().nonnegative().optional(),
  bsi_certification_id: z.string().nullish(),
  _env: z.enum(["TEST", "LIVE"]),
});

export interface FiskalyOptionen {
  /** Pause zwischen zwei Fragen nach einem Export; fiskaly erlaubt zwölf je Minute */
  exportWarten?: number;
}

export function fiskalyVerbindung(zugang: FiskalyZugang, tssId: string, { exportWarten = EXPORT_WARTEN }: FiskalyOptionen = {}): TseVerbindung {
  const transaktion = (vorgang: TseVorgang) => `/tss/${tssId}/tx/${vorgang.id}`;

  /** Lehnt fiskaly ab, kam vielleicht schon der vorige Versuch an, nur seine Antwort nicht: Dann zählt, was gespeichert ist */
  const schreibe = async (vorgang: TseVorgang, revision: 1 | 2, auftrag: Auftrag, signal: AbortSignal) =>
    mitAnmeldung(zugang, signal, async (token) => {
      const pfad = transaktion(vorgang);
      try {
        const neu = { ...auftrag, client_id: vorgang.kasseId };
        const antwort = await fiskalyAnfrage({ method: "PUT", pfad: `${pfad}?tx_revision=${revision}`, body: neu, token, signal });
        return { antwort: gelesen(antwort, vorgang), nachgeholt: false };
      } catch (error) {
        if (!(error instanceof FiskalyAbgelehntError) || error.status === 401) throw error;
        const gespeichert = await fiskalyAnfrage({ pfad, token, signal }).then(
          (antwort) => gelesen(antwort, vorgang),
          // Kennt fiskaly den Vorgang nicht, gilt die Ablehnung. Kommt auf die Nachfrage nichts, ist offen, ob es ihn gibt
          (nachfrage: unknown) => {
            if (nachfrage instanceof FiskalyAbgelehntError) return null;
            throw nachfrage;
          },
        );
        if (gespeichert && wieGeschickt(gespeichert, auftrag)) return { antwort: gespeichert, nachgeholt: true };
        if (gespeichert && (gespeichert.state !== "ACTIVE" || gespeichert.latest_revision >= revision))
          throw new TseError(`Diesen Vorgang hat jemand bei fiskaly ${VON_ANDEREN[gespeichert.state]}, nicht OpenBuch.`, { abgelehnt: true, verbraucht: true });
        // Begonnen hat fiskaly ihn, das steht fest: Kennt es ihn jetzt nicht mehr, hat die TSE ihn verloren
        if (revision === 2 && ENDE_UNMOEGLICH.has(error.code))
          throw new TseError(gespeichert ? error.message : "fiskaly kennt den begonnenen Vorgang nicht mehr.", { verbraucht: true });
        throw error;
      }
    });

  const ladeTss = async (signal: AbortSignal) => {
    const antwort = tssSchema.safeParse(await mitAnmeldung(zugang, signal, (token) => fiskalyAnfrage({ pfad: `/tss/${tssId}`, token, signal })));
    if (!antwort.success) throw new TseError("fiskaly hat zur TSE etwas Unerwartetes geantwortet.");
    return antwort.data;
  };

  return {
    async starte(vorgang, signal): Promise<TseStart> {
      // Zu Beginn sind Art und Daten des Vorgangs leer (DSFinV-K, Anhang I)
      const { antwort } = await schreibe(vorgang, 1, { state: "ACTIVE" }, signal);
      return { transaktion: antwort.number, zeit: zeit(antwort.time_start), antwort };
    },

    async beende(vorgang, _start, { art, daten }: TseInhalt, signal): Promise<TseEnde> {
      const raw = { process_type: art, process_data: alsBase64(daten) };
      const { antwort, nachgeholt } = await schreibe(vorgang, 2, { state: "FINISHED", schema: { raw } }, signal);
      if (antwort.state !== "FINISHED" || antwort.time_end === undefined) throw new TseError("fiskaly hat den Vorgang nicht beendet.");
      return {
        transaktion: antwort.number,
        zeit: zeit(antwort.time_end),
        startzeit: zeit(antwort.time_start),
        zaehler: antwort.signature.counter,
        signatur: antwort.signature.value,
        vorgangsdaten: daten,
        nachgeholt,
        antwort,
      };
    },

    async exportiere(ab): Promise<TseExport | null> {
      const signal = AbortSignal.timeout(EXPORT_GRENZE);
      const bis = (await ladeTss(signal)).signature_counter;
      if (bis === undefined) throw new TseError("fiskaly nennt den Stand der TSE nicht.");
      if (bis < ab) return null;
      const pfad = `/tss/${tssId}/export/${crypto.randomUUID()}`;
      const ausschnitt = `?start_signature_counter=${ab}&end_signature_counter=${bis}`;
      const stand = async (method: "PUT" | "GET") =>
        z
          .object({ state: z.string() })
          .catch({ state: "" })
          .parse(
            await mitAnmeldung(zugang, signal, (token) =>
              fiskalyAnfrage(method === "PUT" ? { method, pfad: `${pfad}${ausschnitt}`, token, signal, body: {} } : { pfad, token, signal }),
            ),
          ).state;
      const fertig = async (zustand: string): Promise<void> => {
        if (zustand === "COMPLETED") return;
        if (zustand !== "PENDING" && zustand !== "WORKING") throw new TseError(`fiskaly konnte den Export nicht erstellen${zustand ? ` (${zustand})` : ""}.`);
        await pause(exportWarten);
        return fertig(await stand("GET"));
      };
      await fertig(await stand("PUT"));
      const datei = await mitAnmeldung(zugang, signal, (token) => rohAnfrage({ pfad: `${pfad}/file`, token, signal }));
      return { tar: new Uint8Array(await datei.arrayBuffer()), von: ab, bis };
    },

    async stand(): Promise<TseStand> {
      const signal = AbortSignal.timeout(15_000);
      const tss = await ladeTss(signal);
      const { umgebung } = await angemeldet(zugang, signal);
      if ((tss._env === "LIVE") !== (umgebung === "echt")) throw new TseError("API-Key und TSE gehören zu verschiedenen Umgebungen bei fiskaly.");
      return {
        umgebung,
        bereit: tss.state === "INITIALIZED",
        hinweis: tss.state === "INITIALIZED" ? "" : `Die TSE ist bei fiskaly im Zustand ${tss.state}.`,
        seriennummer: tss.serial_number.toLowerCase(),
        schluessel: tss.public_key,
        algorithmus: tss.signature_algorithm,
        zeitformat: tss.signature_timestamp_format,
        zertifikat: tss.certificate,
        zertifikatBis: zertifikatBis(tss.certificate),
        bsiId: tss.bsi_certification_id ?? "",
      };
    },

    async meldeKasseAn({ id, seriennummer }) {
      await mitAdmin(zugang, tssId, async (token, signal) => {
        const pfad = `/tss/${tssId}/client/${id}`;
        await fiskalyAnfrage({ method: "PUT", pfad, body: { serial_number: seriennummer }, token, signal }).catch(async (error: unknown) => {
          if (!(error instanceof FiskalyAbgelehntError) || error.status !== 409) throw error;
          // Der vorige Versuch hat sie schon angemeldet
          const da = z.object({ serial_number: z.string() }).safeParse(await fiskalyAnfrage({ pfad, token, signal }));
          if (da.data?.serial_number !== seriennummer) throw error;
        });
      });
    },
  };
}
