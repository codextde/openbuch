import type { Lohnposten } from "../lohnarten.ts";
import type { RegelmaessigeBezuege } from "../lohnabrechnung/typen.ts";
import { type Cents, formatEuro } from "../money.ts";

/*
 * Vermögenswirksame Leistungen (Fünftes Vermögensbildungsgesetz): Der Arbeitgeber überweist sie an das Institut (§ 3 Abs. 2). Sein Anteil ist
 * steuerpflichtiger Lohn und Arbeitsentgelt (§ 2 Abs. 6), den Rest wandelt die Person aus ihrem Netto (§ 11). Nicht für Mitglieder des
 * Organs, das eine juristische Person vertritt (§ 1 Abs. 3 Nr. 1).
 */

export interface LohnVwl {
  id: string;
  institut: string;
  vertragsnummer: string;
  ab: string;
  bis: string | null;
  /** Im Monat an das Institut */
  betrag: Cents;
  /** Davon zahlt der Arbeitgeber zusätzlich zum Lohn */
  arbeitgeber: Cents;
  ruht: boolean;
  /** Das Institut bucht den Betrag ab */
  lastschrift: boolean;
  iban: string;
  zweck: string;
}

/** Womit eine Abrechnung rechnet */
export type VwlVertrag = Omit<LohnVwl, "vertragsnummer" | "lastschrift" | "iban" | "zweck">;

export const VWL_ZUSCHUSS = "vwl_zuschuss";
export const VWL_ABZUG = "vwl";

export const vwlFehler = (v: VwlVertrag): string | null =>
  [
    v.bis !== null && v.bis < v.ab ? `${v.institut}: Der Vertrag endet vor seinem Beginn` : null,
    v.betrag <= 0 ? `${v.institut}: Trag den Betrag ein` : null,
    v.arbeitgeber > v.betrag ? `${v.institut}: Der Anteil der Firma ist höher als die ganze Leistung` : null,
  ].find((f) => f !== null) ?? null;

const imMonat = (vertraege: readonly VwlVertrag[] | undefined, jahr: number, monat: number): VwlVertrag[] => {
  const m = `${jahr}-${String(monat).padStart(2, "0")}`;
  return (vertraege ?? []).filter((v) => !v.ruht && v.ab.slice(0, 7) <= m && (v.bis === null || v.bis.slice(0, 7) >= m));
};

/** Vermögenswirksame Leistungen des Monats als Bezug und Abzug der Abrechnung */
export const vwlPosten = (vertraege: readonly VwlVertrag[] | undefined, jahr: number, monat: number): Lohnposten[] =>
  imMonat(vertraege, jahr, monat).flatMap((v): Lohnposten[] => [
    ...(v.arbeitgeber > 0
      ? [
          {
            lohnart: VWL_ZUSCHUSS,
            bezeichnung: "Vermögenswirksame Leistungen, Anteil der Firma",
            betrag: v.arbeitgeber,
            steuer: "laufend",
            sv: "laufend",
            wirkung: "geld",
          } satisfies Lohnposten,
        ]
      : []),
    {
      lohnart: VWL_ABZUG,
      bezeichnung: `Vermögenswirksame Leistungen an ${v.institut}`,
      betrag: -v.betrag,
      steuer: "frei",
      sv: "frei",
      wirkung: "netto",
      dritte: { id: v.id, betrag: v.betrag },
    },
  ]);

export function mitVwl(
  regelmaessig: RegelmaessigeBezuege | undefined,
  vertraege: readonly VwlVertrag[] | undefined,
  jahr: number,
  monat: number,
): RegelmaessigeBezuege | undefined {
  const mehr = imMonat(vertraege, jahr, monat).reduce((s, v) => s + v.arbeitgeber, 0);
  if (mehr === 0) return regelmaessig;
  const { monatlich, imJahr, steuerMonatlich } = regelmaessig ?? { monatlich: 0, imJahr: 0, steuerMonatlich: 0 };
  return { monatlich: monatlich + mehr, imJahr, steuerMonatlich: steuerMonatlich + mehr };
}

export const vwlText = (v: Pick<VwlVertrag, "betrag" | "arbeitgeber">): string =>
  `${formatEuro(v.betrag)} im Monat${v.arbeitgeber > 0 ? `, davon ${formatEuro(v.arbeitgeber)} von der Firma` : ""}`;
