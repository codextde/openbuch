import {
  type KartenFrage,
  lesartWiderlegt,
  pleoBetraege,
  pleoBewegungen,
  type PleoBuchung,
  pleoClient,
  type PleoClient,
  pleoFrage,
  PspApiError,
  pspLieferung,
} from "@haben/import";
import { z } from "zod";
import { env } from "../../env.ts";
import type { Fenster, Lieferung, PspAdapter } from "./adapter.ts";
import { anfangsbestandAusGuthaben, frageStellen, type KartenKonto, kartenStand, merkeKartenStand, saldoWiderspricht } from "./karten-stand.ts";
import { PspZugangError } from "./mollie-sumup-gocardless.ts";
import { holePleoBelege } from "./pleo-belege.ts";
import { minusDays, utcDay } from "./regeln.ts";

/*
 * Adapter für Pleo: Ausgaben der Firmenkarten, Guthaben und Belege. Welches Vorzeichen Pleo seinen Beträgen gibt, steht in keiner
 * Beschreibung; bis jemand die Richtung bestätigt hat, holt der Abruf nur die neuesten Buchungen für die Rückfrage.
 */

const zugangSchema = z.object({ art: z.literal("schluessel"), schluessel: z.string().min(1) });
type Zugang = z.infer<typeof zugangSchema>;

const configSchema = z.object({ belege: z.boolean().default(true) }).strict();
type Config = z.infer<typeof configSchema>;

const AM_SCHLUESSEL = { felder: ["schluessel"] };

/** Für Tests austauschbar */
export const pleoZugriff = { client: ({ schluessel }: Zugang): PleoClient => pleoClient({ zugang: schluessel, baseUrl: env().PLEO_API_URL }) };

/** So viele Buchungen zeigt die Rückfrage */
const NEUESTE = 30;
/** Pleo schließt eine Buchung nachträglich ab, ihr Tag kann dann schon abgerufen sein */
const UEBERLAPPUNG_TAGE = 7;

type Abruf = Fenster & { accountId: string; now: Date };
type Guthaben = { saldo: number; saldoAm: Date };

function lieferungAus({ accountId, dateFrom, dateTo, now }: Abruf, { bewegungen, unklar }: Pick<ReturnType<typeof pleoBewegungen>, "bewegungen" | "unklar">) {
  const { batch, statement, eventOf } = pspLieferung({
    ...{ provider: "pleo", name: "Pleo", accountId, dateFrom, dateTo, fetchedAt: now.toISOString(), bewegungen, unklar },
  });
  return {
    input: { batch, statement, eventOf },
    inhalt: statement.transactions,
    eintraege: bewegungen.length + unklar.length,
    hinweise: [],
    meldungen: [...new Set(unklar.map((u) => u.reason))],
    leer: batch.movements.length === 0 && unklar.length === 0,
  } satisfies Lieferung;
}

const mitFrage = (abruf: Abruf, frage: KartenFrage, guthaben: Guthaben): Lieferung => ({
  ...lieferungAus(abruf, { bewegungen: [], unklar: [] }),
  hinweise: [
    `${frage.anlass ? `${frage.anlass} ` : ""}Bevor OpenBuch Umsätze übernimmt, sieh dir die Richtung der Beträge an und bestätige sie unter Einstellungen › Bank.`,
  ],
  rueckfrage: (actor) => frageStellen(actor, "pleo", abruf.accountId, frage, guthaben),
});

/** Rückfrage, solange niemand die Richtung bestätigt hat oder die neuen Buchungen gegen die Antwort sprechen */
async function offeneFrage(client: PleoClient, stand: KartenKonto | null, accountId: string, buchungen: PleoBuchung[], saldo: number) {
  const fragen = async (anlass = "") => pleoFrage(await client.neueste(accountId, NEUESTE), anlass) ?? pleoFrage(buchungen, anlass);
  if (!stand?.lesart) return fragen(stand?.frage?.anlass);
  if (lesartWiderlegt(pleoBetraege(buchungen), stand.lesart)) return fragen("Neue Buchungen von Pleo passen nicht zur bestätigten Richtung.");
  const { bewegungen } = pleoBewegungen(buchungen, stand.lesart, { von: "", bis: "9999" });
  return saldoWiderspricht(stand, saldo, bewegungen) ? fragen("Das Guthaben bei Pleo hat sich genau andersherum verändert als die Umsätze.") : null;
}

async function holen(zugang: Zugang, config: Config, abruf: Abruf): Promise<Lieferung> {
  const { accountId, dateFrom, dateTo, now } = abruf;
  const client = pleoZugriff.client(zugang);
  const stand = await kartenStand("pleo", accountId);
  const vorher = await client.guthaben(accountId);
  const buchungen = await client.abgeschlossene(accountId, dateFrom);
  const guthaben = { saldo: (await client.guthaben(accountId)).value, saldoAm: now };
  const frage = await offeneFrage(client, stand, accountId, buchungen, guthaben.saldo);
  if (frage) return mitFrage(abruf, frage, guthaben);
  // Ohne bestätigte Richtung gibt es hier nur, was OpenBuch ohnehin nicht einordnet: Sonst stünde oben eine Frage
  const gelesen = pleoBewegungen(buchungen, stand?.lesart ?? "minus", { von: dateFrom, bis: dateTo });
  return {
    ...lieferungAus(abruf, gelesen),
    // Ohne bestätigte Richtung ist der Zeitraum nicht abgerufen: Kommt die erste Buchung, zählt wieder der gewählte Tag
    offenSeit: stand?.lesart ? null : dateFrom,
    gespeichert: async (actor, bankAccountId) => {
      const hinweise: string[] = [];
      if (gelesen.unklar.length === 0 && vorher.value === guthaben.saldo && stand?.lesart)
        hinweise.push(
          ...(await anfangsbestandAusGuthaben(actor, bankAccountId, { name: "Pleo", guthaben: guthaben.saldo, summe: gelesen.summe, von: dateFrom })),
        );
      const belegeBis = stand?.belegeBis ?? null;
      const belege = config.belege ? await holePleoBelege(actor, client, { firma: accountId, belegeBis, now }) : { meldungen: [], belegeBis };
      await merkeKartenStand(actor, "pleo", accountId, { ...guthaben, belegeBis: stand?.lesart ? belege.belegeBis : null });
      return [...hinweise, ...belege.meldungen];
    },
  };
}

export const pleoAdapter: PspAdapter<Zugang, Config> = {
  provider: "pleo",
  name: "Pleo",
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
  fenster(fetchFrom, now) {
    const dateTo = utcDay(now);
    return { dateFrom: [fetchFrom, dateTo].sort()[0]!, dateTo };
  },
  holen,
  naechsterStart: ({ fetchFrom }, now, { offenSeit }) => offenSeit ?? [minusDays(utcDay(now), UEBERLAPPUNG_TAGE), fetchFrom].sort().at(-1)!,
  standNachFehler: "bisher",
};
