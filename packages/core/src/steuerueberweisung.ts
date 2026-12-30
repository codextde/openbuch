import { addDays } from "./holidays.ts";
import { vorauszahlungsTermineZwischen } from "./liquiditaet-steuern.ts";
import { type Cents, formatDecimal } from "./money.ts";
import type { Rechtsform } from "./rechtsform.ts";
import { type Steuerart, steuerartenFor } from "./steuerzahlung.ts";
import type { Bundesland } from "./steuernummer.ts";
import { ausfuehrungFuerEingang, targetTagAb } from "./target-tage.ts";
import type { VatPeriod } from "./period.ts";

/*
 * Steuern per Überweisung statt Lastschrift. Entrichtet ist die Steuer dann erst an dem Tag, an dem sie dem Finanzamt bzw.
 * der Gemeinde gutgeschrieben wird (§ 224 Abs. 2 Nr. 2 AO); innerhalb von drei Tagen danach fällt kein Säumniszuschlag an
 * (§ 240 Abs. 3 AO). Die Schonfrist verplant OpenBuch nicht.
 */

/** Steuern mit eigenem Zahlungsweg; Solidaritätszuschlag und Kirchensteuer gehen mit ihrer Hauptsteuer */
export const STEUERWEG_ARTEN = ["ust", "est", "kst", "gewst"] as const;
export type SteuerwegArt = (typeof STEUERWEG_ARTEN)[number];

const KURZ = { ust: "USt", est: "ESt", kst: "KSt", gewst: "GewSt" } as const satisfies Record<SteuerwegArt, string>;

/** Welche Steuern eine Firma dieser Rechtsform selbst zahlt */
export function steuerwegArten(rechtsform: Rechtsform): SteuerwegArt[] {
  const arten: readonly string[] = steuerartenFor(rechtsform);
  return STEUERWEG_ARTEN.filter((art) => arten.includes(art));
}

/** Beträge einer Vorauszahlung laut Bescheid, je Termin */
export interface Vorauszahlungsbetrag {
  steuer: Cents;
  soli: Cents;
  kist: Cents;
}

const zeitraumKurz = ({ year, month }: VatPeriod) => (month > 40 ? `${month - 40}. Vj. ${year}` : `${String(month).padStart(2, "0")}/${year}`);

/** „198/113/10010 USt 11/2026“: Steuernummer, Steuerart und Zeitraum, damit das Finanzamt die Zahlung zuordnet */
export const zweckUmsatzsteuer = (kennung: string, period: VatPeriod): string => `${kennung} ${KURZ.ust} ${zeitraumKurz(period)}`.trim();

export const zweckSondervorauszahlung = (kennung: string, year: number): string => `${kennung} ${KURZ.ust}-Sondervorauszahlung ${year}`.trim();

/** Mehrere Steuern in einer Überweisung stehen mit ihrem Betrag im Verwendungszweck, sonst verteilt das Finanzamt selbst (§ 225 AO) */
export function zweckVorauszahlung(art: Exclude<SteuerwegArt, "ust">, kennung: string, termin: string, betrag: Vorauszahlungsbetrag): string {
  const [jahr, monat] = termin.split("-").map(Number) as [number, number];
  const teile = [
    { name: KURZ[art], cents: betrag.steuer },
    { name: "SolZ", cents: betrag.soli },
    { name: "KiSt", cents: betrag.kist },
  ].filter((t) => t.cents > 0);
  const vorn = `${kennung} ${KURZ[art]}-Vorauszahlung ${Math.ceil(monat / 3)}. Vj. ${jahr}`.trim();
  return teile.length > 1 || (teile[0] && teile[0].name !== KURZ[art])
    ? `${vorn} ${teile.map(({ name, cents }) => `${name} ${formatDecimal(cents)}`).join(" ")}`
    : vorn;
}

/** Solidaritätszuschlag und Kirchensteuer, die mit einer Vorauszahlung zusammen gezahlt werden */
export const VORAUSZAHLUNG_TEILE = {
  est: { steuer: "est", soli: "soli", kist: "kist" },
  kst: { steuer: "kst", soli: "soli", kist: null },
  gewst: { steuer: "gewst", soli: null, kist: null },
} as const satisfies Record<Exclude<SteuerwegArt, "ust">, Record<keyof Vorauszahlungsbetrag, Steuerart | null>>;

const summe = ({ steuer, soli, kist }: Vorauszahlungsbetrag): Cents => steuer + soli + kist;

/** Was nach einer Teilzahlung zu einem Termin noch fehlt, nie mehr als der Unterschied */
export function restVorauszahlung(betrag: Vorauszahlungsbetrag, gezahlt: Vorauszahlungsbetrag): Vorauszahlungsbetrag {
  const rest = Math.max(0, summe(betrag) - summe(gezahlt));
  const fehlt = (teil: keyof Vorauszahlungsbetrag) => Math.max(0, betrag[teil] - gezahlt[teil]);
  const teile = { steuer: fehlt("steuer"), soli: fehlt("soli"), kist: fehlt("kist") };
  // Ist alles einer Steuer zugeordnet, lässt sich der Rest nicht aufteilen
  return summe(teile) === rest ? teile : { steuer: rest, soli: 0, kist: 0 };
}

/** Eine Zahlung bis 30 Tage vor einem Termin gehört zu ihm, jede spätere noch zum letzten davor */
const VOR_DEM_TERMIN_TAGE = 30;

/** Ab wann und bis vor welchem Tag eine Zahlung zu diesem Termin gehört */
export function zahlfenster(art: Exclude<SteuerwegArt, "ust">, termin: string, bundesland: Bundesland | null): { ab: string; vor: string } {
  const naechster = vorauszahlungsTermineZwischen(art, addDays(termin, 1), addDays(termin, 200), bundesland)[0]!;
  return { ab: addDays(termin, -VOR_DEM_TERMIN_TAGE), vor: addDays(naechster, -VOR_DEM_TERMIN_TAGE) };
}

/** Termine zwischen zwei Tagen (beide einschließlich), die noch zu überweisen sind */
export function offeneVorauszahlungstermine(input: {
  art: Exclude<SteuerwegArt, "ust">;
  von: string;
  bis: string;
  bundesland: Bundesland | null;
  /** Bis zu diesem Tag deckt die letzte zugeordnete Zahlung dieser Steuer die Termine ab */
  bezahltBis: string | null;
}): string[] {
  return vorauszahlungsTermineZwischen(input.art, input.von, input.bis, input.bundesland).filter((t) => input.bezahltBis === null || t > input.bezahltBis);
}

/** Ausführungstag, damit das Geld spätestens am Fälligkeitstag da ist; nie vor heute */
export function steuerAusfuehrung(faellig: string, heute: string): string {
  const tag = ausfuehrungFuerEingang(faellig);
  return tag < heute ? targetTagAb(heute) : tag;
}
