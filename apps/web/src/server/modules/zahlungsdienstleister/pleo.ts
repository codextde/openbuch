import { type Cents, formatEuro } from "@haben/core";
import { kartenFrage, pleoBewegung, pleoClient, type PleoClient, pleoEntscheide, type PleoKarte, pleoKarten, PspApiError } from "@haben/import";
import { z } from "zod";
import { ausgehend } from "../../ausgehend.ts";
import { env } from "../../env.ts";
import { today } from "../../today.ts";
import type { Lieferung, PspAdapter } from "./adapter.ts";
import { deutschesFenster } from "./deutsches-fenster.ts";
import { type KartenAbruf, kartenLieferung } from "./karten-lieferung.ts";
import { ersterTag, type KartenKonto, kartenStand, kartenWissen, wartetAb } from "./karten-stand.ts";
import { PspZugangError } from "./mollie-sumup-gocardless.ts";
import { holePleoBelege } from "./pleo-belege.ts";
import { minusDays } from "./regeln.ts";

/*
 * Adapter für Pleo: Ausgaben der Firmenkarten, Guthaben und Belege. Welches Vorzeichen Pleo seinen Beträgen gibt, steht in keiner
 * Beschreibung; was daran hängt, wartet, bis jemand die Richtung bestätigt hat. Danach prüft jeder Abruf sie am Guthaben.
 */

const zugangSchema = z.object({ art: z.literal("schluessel"), schluessel: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;

const configSchema = z.object({ belege: z.boolean().default(true) }).strict();
type Config = z.infer<typeof configSchema>;

const PLEO = { provider: "pleo", name: "Pleo" } as const;
const AM_SCHLUESSEL = { felder: ["schluessel"] };

/** Für Tests austauschbar */
export const pleoZugriff = {
  client: ({ schluessel }: Zugang): PleoClient => {
    const baseUrl = env().PLEO_API_URL;
    return pleoClient({ zugang: schluessel, baseUrl, ...(baseUrl ? {} : { dateiFetch: (adresse, init) => ausgehend(adresse, init, false) }) });
  },
};

/** So viele der neuesten Buchungen zieht die Frage heran, auch aus der Zeit vor dem ersten Tag */
const NEUESTE = 100;
const UEBERLAPPUNG_TAGE = 7;
/** Pleo schließt eine Buchung nachträglich ab, mit einem Tag, der schon abgerufen ist. So weit sieht der Abruf dann zurück */
const NACHSEHEN_TAGE = 90;

/** Buchungen und Guthaben vom selben Augenblick: Ändert es sich beim Lesen, liest OpenBuch noch einmal */
async function lies(client: PleoClient, accountId: string, von: string, nochmal = true): Promise<{ karten: PleoKarte[]; saldo: Cents }> {
  const vorher = await client.guthaben(accountId);
  const buchungen = await client.abgeschlossene(accountId, von);
  const nachher = await client.guthaben(accountId);
  if (nochmal && vorher.value !== nachher.value) return lies(client, accountId, von, false);
  return { karten: pleoKarten(buchungen), saldo: nachher.value };
}

const QUELLE = (konto: string) => ({ anbieter: PLEO.provider, konto });

/** Zum ersten Mal geliefert, seit das Guthaben gemerkt ist. Was ein vorgezogener erster Tag dazuholt, stand damals schon darin */
function neueSeit(stand: KartenKonto | null, karten: readonly PleoKarte[], zeilen: ReadonlyMap<string, { gesehenAm: Date }>): Set<string> {
  const { basisAm, ersterTag: bisher } = stand ?? {};
  if (!basisAm) return new Set();
  const neu = karten.filter((b) => {
    const gesehen = zeilen.get(b.id)?.gesehenAm;
    return (!gesehen || gesehen > basisAm) && !(b.tag && bisher && b.tag < bisher);
  });
  return new Set(neu.map((b) => b.id));
}

async function bewerte(
  stand: KartenKonto | null,
  accountId: string,
  { karten: alle, saldo }: { karten: PleoKarte[]; saldo: Cents },
  start: string,
  bis: string,
) {
  const karten = alle.filter((b) => b.tag === null || (b.tag >= start && b.tag <= bis));
  const ids = karten.map((b) => b.id);
  const { zeilen, wissen } = await kartenWissen(QUELLE(accountId), stand, ids);
  const neu = neueSeit(stand, karten, zeilen);
  const einzelnOffen = new Set([...zeilen.values()].flatMap((z) => (z.braucht === "einzeln" && z.antwort === null ? z.buchungId : [])));
  const unterschied = stand?.basis === null || stand?.basis === undefined ? null : saldo - stand.basis;
  const lage = { ...wissen, lesart: stand?.lesart ?? null, belegt: stand?.lesartBelegt ?? false, neu, unterschied, proben: stand?.proben ?? [] };
  return { karten, saldo, neu, ...pleoEntscheide(karten, lage, einzelnOffen) };
}

const unerklaertText = (betrag: Cents) =>
  `Das Guthaben bei Pleo hat sich um ${formatEuro(betrag)} anders verändert, als die neuen Buchungen ergeben. Vielleicht fehlt eine, die OpenBuch nicht lesen kann oder die vor dem ersten Tag des Abrufs liegt. Vergleiche das Konto mit Pleo.`;

async function holen(zugang: Zugang, config: Config, abruf: KartenAbruf): Promise<Lieferung> {
  const { accountId, dateFrom, dateTo, now } = abruf;
  const client = pleoZugriff.client(zugang);
  const stand = await kartenStand(QUELLE(accountId));
  const start = (await ersterTag(QUELLE(accountId))) ?? dateFrom;
  const von = [dateFrom, (await wartetAb(QUELLE(accountId))) ?? dateFrom].sort()[0]!;
  const fern = [minusDays(dateTo, NACHSEHEN_TAGE), start].sort().at(-1)!;
  // let: wird ersetzt, wenn das Guthaben nicht passt und weiter zurück etwas nachträglich abgeschlossen ist
  let lauf = await bewerte(stand, accountId, await lies(client, accountId, von), start, dateTo);
  if (lauf.luecke && fern < von) lauf = await bewerte(stand, accountId, await lies(client, accountId, fern), start, dateTo);
  const { karten, saldo, neu, entscheidungen, belegt, proben, unerklaert } = lauf;
  const frage =
    lauf.frage &&
    kartenFrage([...new Map([...pleoKarten(await client.neueste(accountId, NEUESTE)), ...karten].map((b) => [b.id, b])).values()], lauf.frage, neu);
  const zurueckgelegt = stand?.ersterTag ? start < stand.ersterTag : false;
  const belegeBis = zurueckgelegt ? null : (stand?.belegeBis ?? null);
  return kartenLieferung({
    ...{ anbieter: PLEO, abruf, stand, start, buchungen: karten, entscheidungen, frage },
    bewegung: (b, { betrag }) => pleoBewegung(b, betrag),
    merken: {
      ...{ saldo, saldoAm: now, lesartBelegt: belegt, proben, belegeBis },
      // Solange die Lesart offen ist, zählt die Änderung am Guthaben weiter ab dem letzten, das zu ihr passte
      ...(frage && stand?.basisAm ? {} : { basis: saldo, basisAm: now }),
    },
    bestand: { guthaben: saldo, davor: null },
    hinweise: unerklaert !== 0 && !frage ? [unerklaertText(unerklaert)] : [],
    ...(config.belege && stand?.lesart ? { danach: (actor) => holePleoBelege(actor, client, { firma: accountId, start, belegeBis, now }) } : {}),
  });
}

export const pleoAdapter: PspAdapter<Zugang, Config> = {
  ...PLEO,
  beschreibung:
    "OpenBuch holt, was das Guthaben deiner Firmenkarten bewegt: Käufe, Erstattungen, Aufladungen und Gebühren, dazu die Belege. Dafür braucht es einen API-Schlüssel mit den Rechten „accounting-entries:read“ und „company-balance:read“. Ist die Seite bei Pleo gesperrt, schaltet der Support sie frei.",
  link: { url: "https://app.pleo.io/access", text: "Pleo: API-Schlüssel" },
  zugangName: "Schlüssel",
  felder: [
    { name: "schluessel", label: "API-Schlüssel", art: "geheim", hint: "Pleo zeigt ihn nur einmal. Er liegt verschlüsselt in der Datenbank." },
    {
      name: "belege",
      label: "Belege",
      art: "auswahl",
      config: true,
      standard: true,
      optionen: [
        { wert: true, label: "Abrufen und unter „Zu prüfen“ ablegen" },
        { wert: false, label: "Nicht abrufen" },
      ],
    },
  ],
  zugangLesen: (text) => zugangSchema.parse(JSON.parse(text)),
  configSchema: configSchema as z.ZodType<Config>,
  zugangAusEingabe(eingabe, _config, bisher) {
    const schluessel = eingabe.schluessel?.trim();
    if (!schluessel) {
      if (!bisher) throw new PspZugangError("Der API-Schlüssel fehlt.", AM_SCHLUESSEL);
      return null;
    }
    if (!/^[\x21-\x7e]{8,}$/.test(schluessel))
      throw new PspZugangError("Das ist kein API-Schlüssel von Pleo: Er hat keine Leerzeichen und Umlaute.", AM_SCHLUESSEL);
    return { art: "schluessel", schluessel };
  },
  async pruefen(zugang) {
    const client = pleoZugriff.client(zugang);
    try {
      const firma = await client.firma();
      const { currency } = await client.guthaben(firma);
      if (currency !== "EUR") throw new PspZugangError(`Das Guthaben bei Pleo läuft in ${currency}, OpenBuch übernimmt nur Euro.`);
      await client.neueste(firma, 1);
      return { accountId: firma, keyHint: zugang.schluessel.slice(-4) };
    } catch (error) {
      if (error instanceof PspZugangError) throw error;
      const abgelehnt = error instanceof PspApiError && [401, 403].includes(error.status);
      throw new PspZugangError(`Pleo nimmt den Zugang nicht an: ${error instanceof Error ? error.message : String(error)}`, abgelehnt ? AM_SCHLUESSEL : {});
    }
  },
  fenster: deutschesFenster,
  holen,
  naechsterStart: ({ fetchFrom }, now, { offenSeit }) => {
    const naechster = [minusDays(today(now), UEBERLAPPUNG_TAGE), fetchFrom].sort().at(-1)!;
    return [naechster, offenSeit ?? naechster].sort()[0]!;
  },
  standNachFehler: "bisher",
};
