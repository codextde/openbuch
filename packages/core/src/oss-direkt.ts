import type { KategorieAngabe } from "./direkt-kategorie.ts";
import { landName } from "./laender.ts";
import { ossProbleme, ossQuartalKey, ossQuartalNach, ossQuartalVon } from "./oss.ts";
import { taxIncluded, type Cents } from "./money.ts";
import { istOss, OSS_BEHANDLUNGEN, type OssBehandlung } from "./oss-behandlungen.ts";
import { ACCOUNTS, type Kontenrahmen, type PostingLine, side } from "./posting.ts";
import { formatPercent } from "./skonto.ts";

/*
 * Direkt gebuchte Zahlung mit der Steuer des Ziellands: Verkauf ohne eigene Rechnung, etwa über einen Marktplatz oder Shop.
 * Mit dem One-Stop-Shop ist bei Fernverkäufen keine Rechnung Pflicht (§ 14a Abs. 2 Satz 2 UStG,
 * https://www.gesetze-im-internet.de/ustg_1980/__14a.html); die Meldung braucht Land, Satz und Tag der Leistung.
 */

export interface OssDirekt {
  /** Mitgliedstaat, dem die Steuer zusteht */
  land: string;
  leistungstag: string;
}

/** Teil von KategorieAngabe, nur bei Erlösen mit der Steuer des Ziellands */
export interface MitOss {
  oss?: OssDirekt | null;
}

export { istOss };

type OssAngabe = Pick<KategorieAngabe, "steuersatz" | "oss"> & { kategorie: OssBehandlung };

export const OSS_EINNAHMEN = Object.fromEntries(
  Object.entries(OSS_BEHANDLUNGEN).map(([key, { kurz }]) => [key, { label: kurz, hint: "Umsatz ohne eigene Rechnung, gemeldet im One-Stop-Shop" }]),
) as Record<OssBehandlung, { label: string; hint: string }>;

/** Was der Buchung fehlt; `zielland` = am Tag der Leistung gilt die Steuer des Ziellands (ossGiltAm) */
export function ossDirektFehler(angabe: OssAngabe, kleinunternehmer: boolean, zielland = true): string | null {
  if (kleinunternehmer) return "Als Kleinunternehmer bildet OpenBuch die Steuer des Ziellands nicht ab.";
  const { land = "", leistungstag = "" } = angabe.oss ?? {};
  if (!land) return "Wähle das Land, dessen Umsatzsteuer gilt.";
  if (!leistungstag) return "Gib das Leistungsdatum an.";
  const [problem] = ossProbleme({
    treatment: angabe.kategorie,
    taxDetails: { foreignPlace: { country: land, noForeignVat: false } },
    rates: [angabe.steuersatz],
    leistungstag,
    kunde: null,
    currency: "EUR",
    abschlag: false,
    kleinunternehmer,
    zielland,
  });
  return problem ? `${problem}.` : null;
}

/** Bank oder Kasse an Erlös und Steuer des Ziellands; eine Erstattung dreht die Seiten */
export function ossDirektPosting(
  { kategorie, steuersatz }: OssAngabe,
  amount: Cents,
  kontenrahmen: Kontenrahmen,
  kostenstellen?: Pick<PostingLine, "kost1" | "kost2">,
  geldkonto: "bank" | "kasse" = "bank",
): PostingLine[] {
  const { erloeseSonder, ustOss, [geldkonto]: konto } = ACCOUNTS[kontenrahmen];
  const tax = taxIncluded(amount, steuersatz);
  return [
    side(konto, amount, true, null),
    { ...side(erloeseSonder[kategorie], amount - tax, false, "OSS"), ...kostenstellen },
    side(ustOss[kategorie], tax, false, "OSS"),
  ].filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Bezahlt wird oft vor dem Versand; mehr als ein Quartal dazwischen ist ein Tippfehler */
export const ossLeistungstagFehler = (leistungstag: string, zahlungstag: string): string | null =>
  ossQuartalKey(ossQuartalVon(leistungstag)) > ossQuartalKey(ossQuartalNach(ossQuartalVon(zahlungstag)))
    ? "Das Leistungsdatum liegt zu weit nach der Zahlung."
    : null;

export const ossDirektText = ({ land }: OssDirekt, steuersatz: number): string =>
  `Erlöse ${landName(land)} ${formatPercent(steuersatz).replace("\u00a0", " ")}`;
