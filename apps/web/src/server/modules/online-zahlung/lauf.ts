import { fehlertext } from "../../fehlertext.ts";
import { umsaetzeHolen, zahlungenBuchen } from "./buchen.ts";
import { abgleichen, andereBeenden, type Zahlung, verwaisteBeenden, zuPruefende } from "./zahlungen.ts";
import { merkeFehler } from "./zugaenge.ts";

/*
 * Wann OpenBuch nach dem Stand einer Zahlung fragt: wenn der Anbieter sich meldet, wenn der Kunde zurückkommt, und stündlich für
 * alles, was offen ist. Instanzen ohne Adresse im Internet kommen so ohne Meldungen aus.
 */

/** Zwei Anlässe kurz nacheinander, etwa Meldung und Rückkehr des Kunden, ergeben eine Frage */
const ABSTAND_MS = 3_000;
const zuletzt = new Map<string, number>();

function geradeGefragt(id: string, now = Date.now()): boolean {
  for (const [key, seit] of zuletzt) if (now - seit > ABSTAND_MS) zuletzt.delete(key);
  if (zuletzt.has(id)) return true;
  zuletzt.set(id, now);
  return false;
}

/** Nach einer Zahlung sofort aufräumen und Umsatz und Buchung holen, ohne dass Anbieter oder Kunde darauf warten */
function buchungAnstossen(zahlung: Zahlung): void {
  andereBeenden(zahlung)
    .then(() => umsaetzeHolen(zahlung))
    .then(zahlungenBuchen)
    .then(({ fehler }) => {
      for (const meldung of fehler) console.warn(meldung);
    })
    .catch((error: unknown) => console.error("Online-Zahlung buchen", error));
}

/** Fragt nach einer Zahlung, höchstens alle paar Sekunden */
export async function nachfragen(zahlung: Zahlung): Promise<Zahlung> {
  if (geradeGefragt(zahlung.id)) return zahlung;
  try {
    const { zahlung: neu, neuBezahlt } = await abgleichen(zahlung);
    if (neuBezahlt) buchungAnstossen(neu);
    return neu;
  } catch (error) {
    zuletzt.delete(zahlung.id);
    await merkeFehler(zahlung.provider, error);
    throw error;
  }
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
      if (!ergebnis.neuBezahlt) continue;
      bezahlt.push(ergebnis.zahlung);
      await andereBeenden(ergebnis.zahlung);
    } catch (error) {
      fehler.push(`Online-Zahlung: ${fehlertext(error)}`);
      await merkeFehler(zahlung.provider, error);
    }
  }
  const konten = new Map(bezahlt.map((z) => [`${z.provider} ${z.accountId}`, z]));
  for (const zahlung of konten.values()) await umsaetzeHolen(zahlung);
  await verwaisteBeenden();
  const buchung = await zahlungenBuchen();
  return { bezahlt: bezahlt.length, gebucht: buchung.gebucht, fehler: [...new Set([...fehler, ...buchung.fehler])] };
}
