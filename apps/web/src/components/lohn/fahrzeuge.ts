import {
  currentYear,
  type DienstwagenZusatz,
  formatEuro,
  type LohnDienstwagen,
  type LohnFahrrad,
  OHNE_WAGENZUSATZ,
  suggestedPrivateUseRate,
  wagenRegelmaessig,
} from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";

/* Dienstwagen und Fahrräder im Mitarbeiterformular: Werte und Prüfung; die Felder stehen in WagenZusatz.tsx und Fahrraeder.tsx */

export type WagenZusatzFeld = "dienstwagenAnschaffung" | "dienstwagenKosten";
export type FahrradFeld = `radAb${number}` | `radBis${number}` | `radPreis${number}`;

export const NEUES_FAHRRAD: LohnFahrrad = { bezeichnung: "", preis: 0, ab: "", bis: null, zusaetzlich: true, umwandlung: 0, nutzungsentgelt: 0 };

/** Kosten je Kilometer in Hundertstel Cent; „0,42“ sind 4.200 */
export function kilometerkosten(text: string): number | null {
  const m = /^(\d{1,2})(?:,(\d{1,4}))?$/.exec(text.trim());
  const wert = m ? Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0")) : 0;
  return wert > 0 ? wert : null;
}
export const kilometerkostenText = (n: number | null): string =>
  n === null ? "" : (n / 10_000).toLocaleString("de-DE", { maximumFractionDigits: 4, useGrouping: false });

/** Die Angaben, wie sie zusammenpassen: Der Satz folgt aus Antrieb, Preis und Anschaffung; ohne eigene Angaben bleibt es bei 1 % und 0,03 % */
export function wagenLesen(d: LohnDienstwagen): LohnDienstwagen {
  const { zusatz, ...wagen } = d;
  const z: DienstwagenZusatz = { ...OHNE_WAGENZUSATZ, ...zusatz };
  const anschaffung = d.antrieb === "verbrenner" ? null : z.anschaffung;
  const moeglich = anschaffung ? suggestedPrivateUseRate(d.antrieb, d.listenpreis, anschaffung) : 100;
  const mitWegen = d.entfernungKm > 0;
  const neu: DienstwagenZusatz = {
    ...z,
    anschaffung,
    satz: d.antrieb === "elektro" ? moeglich : z.satz === 100 ? 100 : moeglich,
    privat: z.privat || z.fahrtenbuch !== null || !mitWegen,
    wege: mitWegen && !z.fahrtenbuch ? z.wege : "monat",
    pauschal15: mitWegen && z.pauschal15,
    direkt: z.nutzungsentgelt > 0 && z.direkt,
  };
  const leer = d.antrieb === "verbrenner" && JSON.stringify(neu) === JSON.stringify(OHNE_WAGENZUSATZ);
  return leer ? wagen : { ...wagen, zusatz: neu };
}

export function wagenZusatzPruefen(d: LohnDienstwagen | null): FieldErrors<WagenZusatzFeld> {
  if (!d) return { dienstwagenAnschaffung: null, dienstwagenKosten: null };
  if (d.antrieb !== "verbrenner" && !d.zusatz?.anschaffung) {
    return { dienstwagenAnschaffung: "Wähle den Tag. Von ihm hängt ab, welcher Teil des Listenpreises zählt.", dienstwagenKosten: null };
  }
  const buch = d.zusatz?.fahrtenbuch;
  const eineFehlt = buch && (buch.kosten === null) !== (buch.netto === null);
  return { dienstwagenAnschaffung: null, dienstwagenKosten: eineFehlt ? "Trag beide Kosten je Kilometer ein, etwa 0,42, oder lass beide leer." : null };
}

export function fahrraederPruefen(raeder: readonly LohnFahrrad[]): Partial<FieldErrors<FahrradFeld>> {
  return Object.assign(
    {},
    ...raeder.map((r, i) => ({
      [`radPreis${i}`]: r.preis < 100_00 ? "Trag die Preisempfehlung ein, etwa 3.499,00." : null,
      [`radAb${i}`]: r.ab ? null : "Wähle den Tag, ab dem das Rad überlassen ist.",
      [`radBis${i}`]: r.bis && r.bis < r.ab ? "Wähle einen Tag ab „Überlassen ab“." : null,
    })),
  );
}

/** Sachbezug des Wagens im Monat, soweit er Entgelt ist */
export const wagenMonatswert = (d: LohnDienstwagen): number => wagenRegelmaessig(d, currentYear(), null);

export const satzText = (d: LohnDienstwagen): string => {
  const satz = d.zusatz?.satz ?? 100;
  return satz === 25 ? "Der Listenpreis zählt zu einem Viertel." : satz === 50 ? "Der Listenpreis zählt zur Hälfte." : "Der Listenpreis zählt ganz.";
};

/** Zusatzangaben in Worten, für die Liste der Änderungen */
export function wagenZusatzText(d: LohnDienstwagen): string {
  const z = d.zusatz;
  if (!z) return "";
  return [
    d.antrieb !== "verbrenner" && satzText(d).slice(0, -1),
    z.fahrtenbuch && "Fahrtenbuch",
    !z.privat && "ohne Privatfahrten",
    z.wege === "fahrten" && "Fahrten einzeln",
    z.pauschal15 && "Fahrten mit 15 % pauschal",
    z.nutzungsentgelt > 0 && `${formatEuro(z.nutzungsentgelt)} Nutzungsentgelt`,
  ]
    .filter(Boolean)
    .map((t) => `, ${t}`)
    .join("");
}
