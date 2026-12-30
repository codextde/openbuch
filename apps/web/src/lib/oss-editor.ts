import {
  type BasisPoints,
  EU_ZIELLAENDER,
  euGebiet,
  euRegelsatz,
  euSatzArt,
  euSteuersaetzeAm,
  formatPercent,
  istOss,
  landName,
  ossGiltAm,
  ossLand,
  ossOrt,
  ossProbleme,
  type OssPruefung,
  type OssWechsel,
  ossZielland,
  type OutgoingTaxDetails,
  type TaxTreatment,
} from "@haben/core";
import type { LineState } from "./editor-lines.ts";

/* Steuer des Ziellands (One-Stop-Shop) in den Editoren von Rechnung, Angebot und Vorlage; Regeln: packages/core/src/oss.ts */

/** Land und Tag, deren Sätze die Positionen anbieten, und die Postleitzahl eines Gebiets mit eigenem Regelsatz; null = deutsche Sätze */
export type OssSatz = { land: string; tag: string; plz?: string } | null;

export function ossSatz(treatment: TaxTreatment, details: OutgoingTaxDetails | null, tag: string): OssSatz {
  const land = ossLand(treatment, details);
  if (!land || !EU_ZIELLAENDER.includes(land)) return null;
  const plz = details?.foreignPlace?.postalCode;
  return { land, tag, ...(plz ? { plz } : {}) };
}

/** Satz der Position: Einer, der nicht für dieses Land gewählt ist oder dort am Tag nicht gilt, wird zum Regelsatz */
export function satzDerPosition({ taxRate, satzLand }: Pick<LineState, "taxRate" | "satzLand">, oss: OssSatz): BasisPoints {
  if (!oss) return satzLand ? 1900 : taxRate;
  if (satzLand === oss.land && euSatzArt(oss.land, taxRate, oss.tag)) return taxRate;
  return euRegelsatz(oss.land, oss.tag, oss.plz) ?? taxRate;
}

/** Gespeicherte Positionen: Ihre Sätze sind für das Land des Belegs gewählt */
export function mitSatzLand<L extends LineState>(lines: readonly L[], treatment: TaxTreatment, details: OutgoingTaxDetails | null): L[] {
  const satzLand = ossLand(treatment, details);
  return satzLand ? lines.map((line) => ({ ...line, satzLand })) : [...lines];
}

export const ossSatzOptionen = (oss: NonNullable<OssSatz>) =>
  euSteuersaetzeAm(oss.land, oss.tag).map(({ satz, art, gebiet }) => ({
    value: String(satz),
    label: formatPercent(satz),
    ...(gebiet ? { description: `nur ${gebiet}` } : art === "standard" ? { description: `Regelsatz ${landName(oss.land)}` } : { description: "ermäßigt" }),
  }));

type Ort = NonNullable<OssPruefung["kunde"]>;

/** Steuerangaben mit dem Zielland aus der Anschrift, sobald die Steuer des Ziellands gewählt ist */
export function mitOssZielland(
  treatment: TaxTreatment,
  details: OutgoingTaxDetails | null,
  kunde: Ort | null | undefined,
  lieferung?: OssPruefung["lieferung"],
): OutgoingTaxDetails | null {
  if (!istOss(treatment)) return details;
  const country = ossZielland(treatment, kunde, lieferung);
  const leer = details ?? { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false };
  if (!country) return { ...leer, foreignPlace: null };
  // Nur wo die Postleitzahl den Regelsatz bestimmt (Madeira, Azoren)
  const plz = ossOrt(treatment, kunde, lieferung)?.plz;
  return { ...leer, foreignPlace: { country, noForeignVat: false, ...(plz && euGebiet(country, plz) ? { postalCode: plz } : {}) } };
}

/** Was die Steuerfelder für die Steuer des Ziellands brauchen */
export interface OssAngaben {
  kunde: Ort | null;
  lieferung?: OssPruefung["lieferung"];
  /** Gilt am Tag der Leistung die Steuer des Ziellands? */
  zielland: boolean;
  probleme: string[];
}

export const OHNE_OSS_ANGABEN: OssAngaben = { kunde: null, zielland: false, probleme: [] };

export function ossAngaben(
  werte: Omit<OssPruefung, "zielland" | "kunde"> & { kunde: Ort | null | undefined; wechsel: readonly OssWechsel[] | undefined },
): OssAngaben {
  const { wechsel, kunde = null, lieferung, ...rest } = werte;
  const zielland = ossGiltAm(wechsel ?? [], werte.leistungstag);
  return { kunde, lieferung, zielland, probleme: ossProbleme({ ...rest, kunde, lieferung, zielland }) };
}

/** Wiederkehrende Rechnung: Leistungstag ist der nächste Termin, immer in Euro */
export const vorlageOss = (
  { taxTreatment, taxDetails, nextDate }: { taxTreatment: TaxTreatment; taxDetails: OutgoingTaxDetails | null; nextDate: string },
  lines: readonly { taxRate: BasisPoints }[],
  kleinunternehmer: boolean,
  quelle: { kunde: (Omit<Ort, "land"> & { land?: string | undefined }) | undefined; wechsel: readonly OssWechsel[] | undefined },
): OssAngaben =>
  ossAngaben({
    treatment: taxTreatment,
    taxDetails,
    rates: lines.map((line) => line.taxRate),
    leistungstag: nextDate,
    currency: "EUR",
    abschlag: false,
    kleinunternehmer,
    kunde: quelle.kunde && { ...quelle.kunde, land: quelle.kunde.land ?? "" },
    wechsel: quelle.wechsel,
  });
