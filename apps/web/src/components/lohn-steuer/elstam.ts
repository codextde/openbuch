import { amountError, type Cents, formatDecimal, formatEuro, KONFESSIONEN, type Konfession, parseEuro } from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { getElstam } from "../../server/functions/lohn-steuer.ts";

export type ElstamDaten = Awaited<ReturnType<typeof getElstam>>;
export type ElstamPerson = ElstamDaten["personen"][number];
type Werte = ElstamPerson["werte"];

const STEUERKLASSEN = ["I", "II", "III", "IV", "V", "VI"] as const;
export const steuerklasseText = (n: number) => STEUERKLASSEN[n - 1] ?? String(n);

const BETRAEGE = ["freibetrag", "freibetragJahr", "hinzurechnung", "hinzurechnungJahr", "pkvBasisbeitrag", "pkvBeitragKv", "pkvBeitragPv"] as const;
type Betragsfeld = (typeof BETRAEGE)[number];
export type MerkmalTexte = { steuerklasse: number; konfession: Konfession | ""; faktor: string; kinder: string } & Record<Betragsfeld, string>;
export type MerkmalFeld = "faktor" | "kinder" | Betragsfeld;

export function merkmalTexte(w: Werte): MerkmalTexte {
  const betrag = (n: Cents | undefined) => (n ? formatDecimal(n) : "");
  return {
    steuerklasse: w.steuerklasse,
    konfession: w.konfession ?? "",
    faktor: w.faktor === 1000 ? "" : (w.faktor / 1000).toLocaleString("de-DE", { minimumFractionDigits: 3 }),
    kinder: w.kinderfreibetraege === 0 ? "" : (w.kinderfreibetraege / 1000).toLocaleString("de-DE"),
    ...(Object.fromEntries(BETRAEGE.map((k) => [k, betrag(w[k])])) as Record<Betragsfeld, string>),
  };
}

/** „0,923“ → 923, „1,5“ → 1500; null, wenn es keine Zahl mit höchstens drei Nachkommastellen ist */
function tausendstel(text: string): number | null {
  const m = /^(\d{1,2})(?:,(\d{1,3}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0")) : null;
}

export function merkmaleLesen(t: MerkmalTexte, privat: boolean) {
  const faktor = t.steuerklasse === 4 && t.faktor.trim() ? tausendstel(t.faktor) : 1000;
  const kinder = t.steuerklasse < 5 && t.kinder.trim() ? tausendstel(t.kinder) : 0;
  const betrag = (text: string): Cents | null => (text.trim() ? parseEuro(text) : 0);
  const betraege = Object.fromEntries(BETRAEGE.map((k) => [k, betrag(t[k])])) as Record<Betragsfeld, Cents | null>;
  const mitFaktor = faktor !== null && faktor !== 1000;
  const ungueltig = (k: Betragsfeld) => (betraege[k] === null || betraege[k] < 0 ? amountError() : null);
  const fehltJahr = (monat: Betragsfeld, jahr: Betragsfeld) =>
    betraege[monat] && !betraege[jahr] ? "Trag auch den Jahresbetrag ein; die Lohnsteuerbescheinigung braucht ihn." : null;
  const fehler: FieldErrors<MerkmalFeld> = {
    faktor: faktor === null || faktor < 1 || faktor > 1000 ? "Trag den Faktor mit drei Stellen ein, etwa 0,923." : null,
    kinder: kinder === null || kinder % 500 !== 0 ? "Trag die Zahl der Kinderfreibeträge ein, etwa 0,5 oder 1." : null,
    freibetrag: ungueltig("freibetrag") ?? (mitFaktor && betraege.freibetrag ? "Mit einem Faktor gibt es keinen Freibetrag, er steckt im Faktor." : null),
    freibetragJahr: ungueltig("freibetragJahr") ?? fehltJahr("freibetrag", "freibetragJahr"),
    hinzurechnung: ungueltig("hinzurechnung") ?? (mitFaktor && betraege.hinzurechnung ? "Mit einem Faktor gibt es keinen Hinzurechnungsbetrag." : null),
    hinzurechnungJahr: ungueltig("hinzurechnungJahr") ?? fehltJahr("hinzurechnung", "hinzurechnungJahr"),
    pkvBasisbeitrag: privat ? ungueltig("pkvBasisbeitrag") : null,
    pkvBeitragKv: privat ? ungueltig("pkvBeitragKv") : null,
    pkvBeitragPv: privat ? ungueltig("pkvBeitragPv") : null,
  };
  const { pkvBasisbeitrag, pkvBeitragKv, pkvBeitragPv, freibetrag, freibetragJahr, hinzurechnung, hinzurechnungJahr } = betraege;
  const werte = {
    steuerklasse: t.steuerklasse,
    faktor: faktor ?? 1000,
    kinderfreibetraege: kinder ?? 0,
    konfession: t.konfession || null,
    freibetrag: freibetrag ?? 0,
    freibetragJahr: freibetrag ? (freibetragJahr ?? 0) : 0,
    hinzurechnung: hinzurechnung ?? 0,
    hinzurechnungJahr: hinzurechnung ? (hinzurechnungJahr ?? 0) : 0,
    ...(privat ? { pkvBasisbeitrag: pkvBasisbeitrag ?? 0, pkvBeitragKv: pkvBeitragKv ?? 0, pkvBeitragPv: pkvBeitragPv ?? 0 } : {}),
  };
  return { werte, fehler };
}

/** Merkmale in einer Zeile: „Steuerklasse IV mit Faktor 0,923, 0,5 Kinderfreibeträge, ev (evangelisch)“ */
export function merkmaleText(w: Pick<Werte, "steuerklasse" | "faktor" | "kinderfreibetraege" | "konfession" | "freibetrag" | "hinzurechnung">): string {
  const zahl = (n: number, stellen = 0) => (n / 1000).toLocaleString("de-DE", { minimumFractionDigits: stellen });
  return [
    `Steuerklasse ${steuerklasseText(w.steuerklasse)}${w.faktor === 1000 ? "" : ` mit Faktor ${zahl(w.faktor, 3)}`}`,
    ...(w.kinderfreibetraege > 0 ? [`${zahl(w.kinderfreibetraege)} ${w.kinderfreibetraege === 1000 ? "Kinderfreibetrag" : "Kinderfreibeträge"}`] : []),
    w.konfession ? KONFESSIONEN[w.konfession] : "keine Kirchensteuer",
    ...(w.freibetrag > 0 ? [`Freibetrag ${formatEuro(w.freibetrag)} im Monat`] : []),
    ...(w.hinzurechnung > 0 ? [`Hinzurechnung ${formatEuro(w.hinzurechnung)} im Monat`] : []),
  ].join(", ");
}
