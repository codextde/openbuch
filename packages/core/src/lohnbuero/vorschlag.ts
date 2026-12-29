import type { DirectSuggestion } from "../direkt-vorschlag.ts";
import { type MatchTransaction, TAX_OFFICE } from "../matching.ts";
import { formatEuro, type Cents } from "../money.ts";

/*
 * Vorschlag im Bankabgleich für die Zahlungen einer Lohnbuchung aus dem Lohnbüro. Finanzamt und Krankenkasse buchen genau den Betrag
 * der Abrechnung ab; Nettolöhne gehen einzeln hinaus, erkennbar am Verwendungszweck.
 */

/** Was von einer Lohnbuchung noch zu zahlen ist */
export interface LohnbueroZahlung {
  art: "netto" | "lohnsteuer" | "sozialversicherung";
  /** Bei Steuer und Beiträgen der Betrag der Abrechnung, bei Nettolöhnen der offene Rest */
  betrag: Cents;
  /** Krankenkasse, wie sie in der Lohnbuchung steht */
  name: string | null;
  /** Monat der Abrechnung, etwa „November 2026“ */
  monat: string;
}

const KRANKENKASSE = /krankenkasse|knappschaft|minijob|\b(aok|barmer|dak|tk|ikk|bkk|hkk|kkh|hek)\b|techniker/i;
/** „Entgelt“ und „Vergütung“ schreiben auch Lieferanten und freie Mitarbeiter; dort zählt nur der genaue Betrag */
const LOHNZWECK = /\b(lohn|löhne|gehalt|gehälter|gehaltszahlung|lohnzahlung|bezüge)\b/i;

/** Kommt das erste Wort des Namens in der Gegenpartei vor? „AOK Bremen“ passt zu „AOK Bremen/Bremerhaven“ */
const nenntKasse = (gegenpartei: string, name: string | null) => {
  const wort = name?.trim().split(/\s+/)[0]?.toLowerCase();
  return KRANKENKASSE.test(gegenpartei) || Boolean(wort && wort.length > 2 && gegenpartei.toLowerCase().includes(wort));
};

export function suggestLohnbuero(
  tx: Pick<MatchTransaction, "amount" | "counterpartyName" | "purpose">,
  offen: readonly LohnbueroZahlung[],
): DirectSuggestion | null {
  if (tx.amount >= 0 || offen.length === 0) return null;
  const betrag = -tx.amount;
  const genau = (art: LohnbueroZahlung["art"], passt: (z: LohnbueroZahlung) => boolean) =>
    offen.filter((z) => z.art === art && z.betrag === betrag && passt(z));
  // Zwei Monate mit demselben Betrag sind kein Hindernis: Beide stehen auf demselben Konto, der älteste gilt zuerst als bezahlt
  const steuer = TAX_OFFICE.test(tx.counterpartyName) ? genau("lohnsteuer", () => true).at(-1) : undefined;
  if (steuer) return { kind: "lohnsteuer", reasons: [`Lohnsteuer der Lohnbuchung ${steuer.monat}`] };
  const beitrag = genau("sozialversicherung", (z) => nenntKasse(tx.counterpartyName, z.name)).at(-1);
  if (beitrag) {
    return { kind: "sozialversicherung", reasons: [`Beiträge${beitrag.name ? ` an ${beitrag.name}` : ""} laut Lohnbuchung ${beitrag.monat}`] };
  }
  const netto = offen.filter((z) => z.art === "netto");
  const rest = netto.reduce((s, z) => s + z.betrag, 0);
  if (betrag > rest || !(LOHNZWECK.test(tx.purpose) || netto.some((z) => z.betrag === betrag))) return null;
  return { kind: "lohn", reasons: [`Offene Nettolöhne aus Lohnbuchungen: ${formatEuro(rest)}`] };
}
