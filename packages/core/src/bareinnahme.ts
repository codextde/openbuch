import { istSphaerenEinnahme, SPHAEREN_EINNAHMEN } from "./sphaeren-einnahmen.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { taxIncluded, type BasisPoints, type Cents } from "./money.ts";
import { istOss, OSS_BEHANDLUNGEN } from "./oss-behandlungen.ts";
import { type MitOss, ossDirektFehler, ossDirektPosting, ossDirektText } from "./oss-direkt.ts";
import { ACCOUNTS, side, type Kontenrahmen, type PostingLine } from "./posting.ts";

/*
 * Bareinnahme ohne Rechnung im Kassenbuch (#276), auch als Tagessumme, etwa Barverkäufe auf dem Markt an Privatkunden.
 *
 * - An Privatkunden besteht keine Rechnungspflicht (§ 14 Abs. 2 Satz 1 Nr. 2 UStG); die Umsatzsteuer entsteht trotzdem mit
 *   der Leistung (§ 13 Abs. 1 Nr. 1 UStG). Haben bucht sie am Tag der Bareinnahme, bei Ist- wie bei Soll-Versteuerung,
 *   wie „Direkt buchen“ im Bankabgleich (direkt-kategorie.ts): Ohne Rechnung kennt Haben keinen anderen Zeitpunkt, und
 *   beim Barverkauf fallen Leistung und Zahlung zusammen.
 * - Regulär mit 19 % oder 7 % (§ 12 Abs. 1 und 2 UStG): Kasse an Erlöse und fällige Umsatzsteuer, Kz 81 bzw. 86.
 * - Regulär mit 0 %: nur Photovoltaik (§ 12 Abs. 3 UStG), Kz 87 wie bei einer Rechnung zu 0 % (ST-065).
 * - Kleinunternehmer (§ 19 UStG): ohne Umsatzsteuer auf das Erlöskonto für Kleinunternehmer.
 * - Steuerfrei: nur Umsätze nach § 4 Nr. 8 bis 29 UStG ohne Vorsteuerabzug (etwa Heilbehandlung, Unterricht), Kz 48 wie
 *   bei einer Rechnung mit der Behandlung „steuerfrei“. Innergemeinschaftliche Lieferungen und Ausfuhren (§ 4 Nr. 1 UStG)
 *   brauchen Rechnung und Nachweise und bleiben bei den Rechnungen.
 * - Spende und Zuschuss ohne Gegenleistung (#3769): kein Umsatz, wie die gleichnamigen Kategorien der Bank
 *   (sphaeren-einnahmen.ts). Ohne Kennzahl und nur mit eingeschalteten Sphären.
 * - Steuer des Ziellands: Verkauf an Privatkunden im EU-Ausland, wie bei der Bank (oss-direkt.ts), mit Land und Leistungstag.
 */

export const BAREINNAHME_BEHANDLUNGEN = {
  regulaer: "Regulär besteuert (19 %, 7 % oder 0 %)",
  kleinunternehmer: "Kleinunternehmer (§ 19 UStG)",
  steuerfrei: "Steuerfrei nach § 4 Nr. 8 bis 29 UStG",
  spendeErhalten: SPHAEREN_EINNAHMEN.spendeErhalten.label,
  zuschuss: SPHAEREN_EINNAHMEN.zuschuss.label,
  oss_ware: OSS_BEHANDLUNGEN.oss_ware.kurz,
  oss_digital: OSS_BEHANDLUNGEN.oss_digital.kurz,
  oss_dienst: OSS_BEHANDLUNGEN.oss_dienst.kurz,
} as const;

export type BareinnahmeBehandlung = keyof typeof BAREINNAHME_BEHANDLUNGEN;

export const BAREINNAHME_BEHANDLUNG_KEYS = Object.keys(BAREINNAHME_BEHANDLUNGEN) as [BareinnahmeBehandlung, ...BareinnahmeBehandlung[]];

/** Behandlung und Steuersatz einer Bareinnahme; gespeichert an der Zeile im Kassenbuch (tax_treatment, tax_rate) */
export interface BareinnahmeAngabe extends MitOss {
  behandlung: BareinnahmeBehandlung;
  /** Basispunkte: 1900, 700 oder 0 (Photovoltaik) bei „regulaer“, der Satz des Ziellands, sonst 0 */
  steuersatz: BasisPoints;
}

// Eigene Behandlungen und Sätze, nicht die Eigenschaften aus TAX_TREATMENTS (#2557)
const SAETZE = [1900, 700, 0] as const;

/** Was die Bareinnahme verhindert; null = buchbar. kleinunternehmer: Stand am Tag der Bareinnahme */
export function bareinnahmeFehler(angabe: BareinnahmeAngabe, kleinunternehmer: boolean): string | null {
  if (istOss(angabe.behandlung)) return ossDirektFehler({ ...angabe, kategorie: angabe.behandlung }, kleinunternehmer);
  if (angabe.behandlung !== "regulaer") {
    if (angabe.steuersatz !== 0)
      return istSphaerenEinnahme(angabe.behandlung)
        ? "Spenden und Zuschüsse buchst du ohne Steuer (0 %)."
        : "Kleinunternehmer und steuerfreie Umsätze buchst du ohne Steuer (0 %).";
    if (angabe.behandlung === "kleinunternehmer" && !kleinunternehmer) {
      return "Am Tag der Bareinnahme bist du nicht Kleinunternehmer; bitte regulär besteuert oder steuerfrei buchen.";
    }
    return null;
  }
  if (kleinunternehmer) return "Als Kleinunternehmer weist du keine Umsatzsteuer aus (§ 19 UStG); bitte „Kleinunternehmer“ wählen.";
  if (!(SAETZE as readonly number[]).includes(angabe.steuersatz)) return "Der Steuersatz muss 19 %, 7 % oder 0 % (Photovoltaik) sein.";
  return null;
}

/** Netto und Steuer im Betrag (Vorzeichen wie in der Kasse) */
export function bareinnahmeAnteil(angabe: BareinnahmeAngabe, amount: Cents): { base: Cents; tax: Cents } {
  const tax = angabe.behandlung === "regulaer" || istOss(angabe.behandlung) ? taxIncluded(amount, angabe.steuersatz) : 0;
  return { base: amount - tax, tax };
}

/** Summen wie bei einer Rechnung mit einem Steuersatz: für EÜR und Voranmeldung, die mit Rechnungssummen rechnen */
export function bareinnahmeTotals(angabe: BareinnahmeAngabe, amount: Cents): InvoiceTotals {
  const { base, tax } = bareinnahmeAnteil(angabe, amount);
  return { net: base, tax, gross: amount, taxes: [{ rate: angabe.steuersatz, base, tax }] };
}

/**
 * Buchung: Kasse an Erlöse und fällige Umsatzsteuer (kein „nicht fällig“, auch bei Ist), an das Erlöskonto für
 * Kleinunternehmer oder für steuerfreie Umsätze, eine Spende oder ein Zuschuss an sonstige betriebliche Erträge. Ein
 * Storno (negativ) dreht die Seiten. Prüft den Kleinunternehmer-Stand nicht; das macht der Aufrufer mit
 * bareinnahmeFehler. Kostenstellen wie bei „Direkt buchen“ (kategoriePosting): KOST1 und KOST2 am Erlös, an der
 * Umsatzsteuer nur die KOST1 (#484).
 */
export function bareinnahmePosting(
  angabe: BareinnahmeAngabe,
  amount: Cents,
  kontenrahmen: Kontenrahmen,
  kostenstellen?: Pick<PostingLine, "kost1" | "kost2">,
): PostingLine[] {
  const fehler = bareinnahmeFehler(angabe, angabe.behandlung === "kleinunternehmer");
  if (fehler) throw new RangeError(fehler);
  if (istOss(angabe.behandlung)) return ossDirektPosting({ ...angabe, kategorie: angabe.behandlung }, amount, kontenrahmen, kostenstellen, "kasse");
  const accounts = ACCOUNTS[kontenrahmen];
  const lines: PostingLine[] = [side(accounts.kasse, amount, true, null)];
  const erloes = (...args: Parameters<typeof side>) => ({ ...side(...args), ...kostenstellen });
  if (angabe.behandlung === "kleinunternehmer") {
    lines.push(erloes(accounts.erloeseSonder.kleinunternehmer, amount, false, "KU"));
  } else if (angabe.behandlung === "steuerfrei") {
    lines.push(erloes(accounts.erloeseSonder.steuerfrei, amount, false, "Steuerfrei"));
  } else if (istSphaerenEinnahme(angabe.behandlung)) {
    lines.push(erloes(accounts.sonstigeErtraege, amount, false, null));
  } else if (angabe.steuersatz === 0) {
    lines.push(erloes(accounts.erloeseNullsatz, amount, false, "USt0"));
  } else {
    const rate = angabe.steuersatz as Exclude<(typeof SAETZE)[number], 0>;
    const { base, tax } = bareinnahmeAnteil(angabe, amount);
    const code = rate === 1900 ? "USt19" : "USt7";
    const steuerKost1 = kostenstellen?.kost1 ? { kost1: kostenstellen.kost1 } : {};
    lines.push(erloes(accounts.erloese[rate], base, false, code), { ...side(accounts.ust[rate], tax, false, code), ...steuerKost1 });
  }
  return lines.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Kurz für Kassenbuch und Buchungstext: „19 %“, „Kleinunternehmer (§ 19 UStG)“, „steuerfrei (§ 4 Nr. 8 bis 29 UStG)“, „Spende (erhalten)“ */
export function bareinnahmeText(angabe: BareinnahmeAngabe): string {
  if (angabe.behandlung === "kleinunternehmer") return "Kleinunternehmer (§ 19 UStG)";
  if (angabe.behandlung === "steuerfrei") return "steuerfrei (§ 4 Nr. 8 bis 29 UStG)";
  if (istSphaerenEinnahme(angabe.behandlung)) return BAREINNAHME_BEHANDLUNGEN[angabe.behandlung];
  if (istOss(angabe.behandlung)) return angabe.oss ? ossDirektText(angabe.oss, angabe.steuersatz) : BAREINNAHME_BEHANDLUNGEN[angabe.behandlung];
  return angabe.steuersatz === 0 ? "0 % (Photovoltaik, § 12 Abs. 3 UStG)" : `${angabe.steuersatz / 100} %`;
}
