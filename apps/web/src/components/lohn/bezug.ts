import {
  amountError,
  type Cents,
  formatDecimal,
  formatEuro,
  formatHundredths,
  LOHN_INTERVALLE,
  type LohnIntervall,
  parseEuro,
  unpfaendbarMoeglich,
} from "@haben/core";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { getLohnarten } from "../../server/functions/lohnbezuege.ts";

/* Ein Bezug oder Abzug als Text im Dialog und in Worten in der Liste */

export type Lohnart = Awaited<ReturnType<typeof getLohnarten>>[number];

export interface Bezug {
  id: string;
  lohnart: string;
  bezeichnung: string;
  von: string;
  bis: string | null;
  intervall: LohnIntervall;
  menge: number | null;
  satz: Cents | null;
  betrag: Cents | null;
  unpfaendbar: boolean;
}

export interface BezugTexte {
  lohnart: string;
  bezeichnung: string;
  von: string;
  bis: string;
  intervall: LohnIntervall;
  menge: string;
  satz: string;
  betrag: string;
  unpfaendbar: boolean;
  vorarbeitgeber: string;
  nachAustritt: string;
}

export type BezugFeld = "lohnart" | "menge" | "satz" | "betrag" | "bis" | "vorarbeitgeber" | "nachAustritt";

/** Was die Steuer auf Einmaliges über den Lohn bei anderen wissen will: im Jahr des Eintritts und nach dem Austritt */
export type BezugFragen = Record<"vorarbeitgeber" | "nachAustritt", boolean>;
export const KEINE_FRAGEN: BezugFragen = { vorarbeitgeber: false, nachAustritt: false };

const ohneNullen = (text: string) => text.replace(/,00$/, "").replace(/(,\d)0$/, "$1");
export const stundenText = (menge: number) => ohneNullen(formatHundredths(menge));

export function bezugTexte(b: Bezug | null, monat: string, lohnart: string): BezugTexte {
  const betrag = (n: number | null) => (n === null ? "" : formatDecimal(n));
  return {
    lohnart: b?.lohnart ?? lohnart,
    bezeichnung: b?.bezeichnung ?? "",
    von: b?.von.slice(0, 7) ?? monat,
    bis: b && b.intervall !== "einmal" ? (b.bis?.slice(0, 7) ?? "") : "",
    intervall: b?.intervall ?? "einmal",
    menge: b?.menge ? stundenText(b.menge) : "",
    satz: betrag(b?.satz ?? null),
    betrag: betrag(b?.betrag ?? null),
    unpfaendbar: b?.unpfaendbar ?? false,
    vorarbeitgeber: "",
    nachAustritt: "",
  };
}

/** Stunden mit höchstens zwei Nachkommastellen in Hundertsteln */
export function stundenLesen(text: string): number | null {
  const m = /^(\d{1,3})(?:,(\d{1,2}))?$/.exec(text.trim());
  const n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : 0;
  return n > 0 ? n : null;
}

/** Werte für den Server und je Feld die Meldung */
export function bezugLesen(t: BezugTexte, art: Lohnart | undefined, fragen: BezugFragen) {
  const stunden = art?.stunden !== undefined;
  const menge = stunden ? stundenLesen(t.menge) : null;
  const satz = stunden && t.satz.trim() ? parseEuro(t.satz) : null;
  const betrag = stunden ? null : parseEuro(t.betrag);
  const eingetragen = (feld: keyof BezugFragen) => fragen[feld] && t[feld].trim() !== "";
  const lohn = (feld: keyof BezugFragen) => (eingetragen(feld) ? parseEuro(t[feld]) : null);
  const lohnFehler = (feld: keyof BezugFragen) => (eingetragen(feld) && lohn(feld) === null ? amountError("den Lohn", undefined, { optional: true }) : null);
  const fehler: FieldErrors<BezugFeld> = {
    lohnart: art ? null : "Wähl eine Lohnart.",
    menge: stunden && menge === null ? "Trag die Stunden ein, etwa 7,5." : null,
    satz: stunden && t.satz.trim() && !(satz && satz > 0) ? amountError("den Satz je Stunde", undefined, { optional: true }) : null,
    betrag: !stunden && !(betrag && betrag > 0) ? amountError() : null,
    bis: t.bis && t.bis < t.von ? "Das Ende liegt vor dem Beginn." : null,
    vorarbeitgeber: lohnFehler("vorarbeitgeber"),
    nachAustritt: lohnFehler("nachAustritt"),
  };
  const werte = {
    lohnart: t.lohnart,
    bezeichnung: t.bezeichnung.trim(),
    von: t.von,
    bis: t.intervall !== "einmal" && t.bis ? t.bis : null,
    intervall: t.intervall,
    menge,
    satz,
    betrag,
    unpfaendbar: t.unpfaendbar && art !== undefined && unpfaendbarMoeglich(art.key, art),
    vorarbeitgeber: lohn("vorarbeitgeber"),
    nachAustritt: lohn("nachAustritt"),
  };
  return { werte, fehler };
}

export interface Stundensaetze {
  stundensatz: Cents | null;
  /** Grundlohn je Stunde, aus dem die Zuschläge nach § 3b EStG gerechnet werden */
  grundlohnsatz: Cents | null;
}

/** Satz je Stunde, wenn keiner eingetragen ist */
export function satzVorgabe(art: Lohnart | undefined, s: Stundensaetze): Cents | null {
  const basis = art?.zuschlag ? s.grundlohnsatz : s.stundensatz;
  return basis === null || !art?.stunden ? null : Math.round((basis * art.stunden.prozent) / 100);
}

/** „10,5 Stunden × 20,00 €“, „150,00 €, jeden Monat bis Dezember 2027“ */
export function bezugText(b: Bezug, art: Lohnart | undefined, saetze: Stundensaetze): string {
  const satz = b.satz ?? satzVorgabe(art, saetze);
  const betrag = b.menge ? `${stundenText(b.menge)} Stunden${satz === null ? "" : ` × ${formatEuro(satz)}`}` : formatEuro(b.betrag ?? 0);
  const wert = b.unpfaendbar ? `${betrag}, unpfändbar` : betrag;
  if (b.intervall === "einmal") return wert;
  const label = LOHN_INTERVALLE[b.intervall].label;
  return `${wert}, ${label.charAt(0).toLowerCase()}${label.slice(1)}${b.bis ? ` bis ${formatMonthLabel(b.bis.slice(0, 7))}` : ""}`;
}
