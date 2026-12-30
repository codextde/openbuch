import { fehlertext } from "../../fehlertext.ts";
import { jeFirma } from "../../firmen/kontext.ts";
import { umsaetzeHolen, zahlungenBuchen, zugeordneteErkennen } from "./buchen.ts";
import { abgleichen, type Beginn, seiteZumBezahlen, ueberfluessigeBeenden, type Zahlung, verwaisteBeenden, zuPruefende } from "./zahlungen.ts";
import { merkeFehler } from "./zugaenge.ts";

/*
 * Wann OpenBuch nach dem Stand einer Zahlung fragt: wenn der Anbieter sich meldet, wenn der Kunde zurückkommt, und stündlich für
 * alles, was offen ist. Instanzen ohne Adresse im Internet kommen so ohne Meldungen aus.
 */

/** Anlässe kurz nacheinander, etwa die Meldung und die Rückkehr des Kunden, ergeben eine Frage, und alle warten auf ihre Antwort */
const ABSTAND_MS = 1_000;
const zuletzt = jeFirma(() => new Map<string, { seit: number; invoiceId: string; antwort: Promise<Zahlung> }>());

/** Hat der Kunde bezahlt, schließt OpenBuch andere offene Seiten und holt Umsatz und Buchung, ohne dass Anbieter oder Kunde darauf warten */
async function nacharbeiten(zahlung: Zahlung): Promise<void> {
  await ueberfluessigeBeenden(zahlung.invoiceId);
  if (zahlung.status !== "bezahlt") return;
  await umsaetzeHolen(zahlung);
  const { fehler } = await zahlungenBuchen();
  for (const meldung of fehler) console.warn(meldung);
}

async function fragen(zahlung: Zahlung): Promise<Zahlung> {
  try {
    const { zahlung: neu, wurde } = await abgleichen(zahlung);
    if (wurde === "bezahlt" || wurde === "in_bearbeitung") nacharbeiten(neu).catch((error: unknown) => console.error("Online-Zahlung buchen", error));
    return neu;
  } catch (error) {
    zuletzt.delete(zahlung.id);
    await merkeFehler(zahlung.provider, error);
    throw error;
  }
}

/** Fragt nach einer Zahlung, höchstens einmal in der Sekunde */
export function nachfragen(zahlung: Zahlung, now = Date.now()): Promise<Zahlung> {
  for (const [id, { seit }] of zuletzt) if (now - seit > ABSTAND_MS) zuletzt.delete(id);
  const antwort = zuletzt.get(zahlung.id)?.antwort ?? fragen(zahlung);
  if (!zuletzt.has(zahlung.id)) zuletzt.set(zahlung.id, { seit: now, invoiceId: zahlung.invoiceId, antwort });
  return antwort;
}

/** Beginnt eine Zahlung oder setzt sie fort. Kommt der Kunde vom Anbieter zurück, zählt nicht mehr, was OpenBuch davor erfahren hat */
export async function beginneZahlung(b: Beginn): Promise<string> {
  const url = await seiteZumBezahlen(b);
  for (const [id, { invoiceId }] of zuletzt) if (invoiceId === b.invoiceId) zuletzt.delete(id);
  return url;
}

/** Nach einem Fehler beim Anbieter wartet der Takt so lange */
const PAUSE_MS = 5 * 60_000;
/** Ende der laufenden Pause */
const pause = jeFirma(() => ({ bis: 0 }));

/**
 * Alle paar Sekunden: Ist eine Rechnung storniert, überwiesen oder von Hand zugeordnet, schließt OpenBuch die offene Seite zum
 * Bezahlen und erkennt eingegangene Zahlungen als zugeordnet. Beides folgt aus dem Stand der Bücher, egal, wer ihn geändert hat.
 */
export async function onlineZahlungenAufraeumen(): Promise<void> {
  await zugeordneteErkennen();
  if (Date.now() < pause.bis) return;
  await ueberfluessigeBeenden().catch((error: unknown) => {
    pause.bis = Date.now() + PAUSE_MS;
    console.error("Offene Seiten zum Bezahlen schließen", error);
  });
}

export interface Zahlungslauf {
  bezahlt: number;
  gebucht: number;
  fehler: string[];
}

/** Stündlich, nach dem Abruf der Umsätze: offene Zahlungen nachfragen, bezahlte buchen */
export async function runDueOnlineZahlungen(): Promise<Zahlungslauf> {
  const fehler: string[] = [];
  const bezahlt: Zahlung[] = [];
  for (const zahlung of await zuPruefende()) {
    try {
      const ergebnis = await abgleichen(zahlung);
      if (ergebnis.wurde === "bezahlt") bezahlt.push(ergebnis.zahlung);
    } catch (error) {
      fehler.push(`Online-Zahlung: ${fehlertext(error)}`);
      await merkeFehler(zahlung.provider, error);
    }
  }
  const konten = new Map(bezahlt.map((z) => [`${z.provider} ${z.accountId}`, z]));
  for (const zahlung of konten.values()) await umsaetzeHolen(zahlung);
  await verwaisteBeenden();
  await ueberfluessigeBeenden().catch((error: unknown) => fehler.push(`Online-Zahlung: ${fehlertext(error)}`));
  const buchung = await zahlungenBuchen();
  return { bezahlt: bezahlt.length, gebucht: buchung.gebucht, fehler: [...new Set([...fehler, ...buchung.fehler])] };
}
