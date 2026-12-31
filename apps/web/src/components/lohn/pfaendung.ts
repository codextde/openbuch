import {
  addDays,
  amountError,
  type Cents,
  formatDecimal,
  formatEuro,
  germanDay,
  isValidIban,
  PFAENDUNG_ARTEN,
  type PfaendungArt,
  parseEuro,
} from "@haben/core";
import type { PfaendungStand } from "../../server/modules/lohn/index.ts";
import { formatDate } from "../../lib/format.ts";
import { boundsError } from "../../lib/date-input.ts";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import type { FieldErrors } from "../../lib/use-submit-check.ts";

/* Pfändungen einer Person: Texte, Werte und Prüfung für PfaendungDialog.tsx und Pfaendungen.tsx */

export interface PfaendungTexte {
  art: PfaendungArt;
  glaeubiger: string;
  aktenzeichen: string;
  zugestelltAm: string;
  zugestelltUm: string;
  ab: string;
  bis: string;
  forderung: string;
  unterhaltspflichten: number;
  freibetrag: string;
  betrag: string;
  iban: string;
  zweck: string;
  erklaertAm: string;
}

const betragText = (n: Cents | null) => (n === null ? "" : formatDecimal(n));

export const pfaendungTexte = (p: PfaendungStand | null, monat: string): PfaendungTexte =>
  p
    ? {
        ...{ art: p.art, glaeubiger: p.glaeubiger, aktenzeichen: p.aktenzeichen, zugestelltAm: p.zugestelltAm, zugestelltUm: p.zugestelltUm },
        ...{ ab: p.ab.slice(0, 7), bis: p.bis?.slice(0, 7) ?? "", unterhaltspflichten: p.unterhaltspflichten },
        ...{ forderung: betragText(p.forderung), freibetrag: betragText(p.freibetrag), betrag: betragText(p.betrag) },
        ...{ iban: p.iban, zweck: p.zweck, erklaertAm: p.erklaertAm ?? "" },
      }
    : {
        ...{ art: "pfaendung", glaeubiger: "", aktenzeichen: "", zugestelltAm: "", zugestelltUm: "", ab: monat, bis: "", unterhaltspflichten: 0 },
        ...{ forderung: "", freibetrag: "", betrag: "", iban: "", zweck: "", erklaertAm: "" },
      };

type PfaendungFeld = "glaeubiger" | "zugestelltAm" | "bis" | "forderung" | "freibetrag" | "betrag" | "iban" | "erklaertAm";

/** Die Erklärung verlangt der Beschluss, nicht eine Abtretung oder das Insolvenzgericht (§ 840 ZPO) */
export const mitErklaerung = (art: PfaendungArt): boolean => art === "pfaendung" || art === "unterhalt";
/** Einen festgesetzten Freibetrag gibt es bei Unterhalt und auf Antrag bei anderen Pfändungen (§§ 850d, 850f ZPO) */
export const ZUGESTELLT: Record<PfaendungArt, string> = {
  pfaendung: "Zugestellt am",
  unterhalt: "Zugestellt am",
  abtretung: "Vertrag vom",
  insolvenz: "Eröffnet am",
};

export function pfaendungLesen(t: PfaendungTexte) {
  const lies = (text: string) => (text.trim() === "" ? null : parseEuro(text));
  const falsch = (text: string, wert: Cents | null, auch0 = false) =>
    text.trim() !== "" && !(wert !== null && (auch0 || wert > 0)) ? amountError("den Betrag", undefined, { optional: true }) : null;
  const [forderung, freibetrag, betrag] = [lies(t.forderung), lies(t.freibetrag), lies(t.betrag)];
  const fehler: FieldErrors<PfaendungFeld> = {
    glaeubiger: t.glaeubiger.trim() ? null : "Trag ein, an wen das Geld geht.",
    zugestelltAm: t.zugestelltAm ? boundsError(t.zugestelltAm, undefined, germanDay(new Date())) : "Wähle den Tag. Er bestimmt den Rang.",
    bis: t.bis && t.bis < t.ab ? "Der letzte Lohn liegt vor dem ersten." : null,
    forderung: falsch(t.forderung, forderung),
    freibetrag:
      falsch(t.freibetrag, freibetrag, true) ??
      (t.art === "unterhalt" && freibetrag === null && betrag === null ? "Trag ein, was der Person nach dem Beschluss im Monat bleibt." : null),
    betrag: falsch(t.betrag, betrag),
    iban: t.iban.trim() === "" || isValidIban(t.iban) ? null : "Trag eine gültige IBAN ein, oder lass das Feld leer.",
    erklaertAm: t.erklaertAm && t.zugestelltAm && t.erklaertAm < t.zugestelltAm ? "Wähle einen Tag ab der Zustellung." : null,
  };
  const werte = {
    ...{ art: t.art, glaeubiger: t.glaeubiger.trim(), aktenzeichen: t.aktenzeichen.trim() },
    ...{ zugestelltAm: t.zugestelltAm, zugestelltUm: t.zugestelltUm },
    ...{ ab: t.ab, bis: t.bis || null, unterhaltspflichten: t.unterhaltspflichten, forderung, freibetrag, betrag },
    ...{ iban: t.iban, zweck: t.zweck.trim(), erklaertAm: mitErklaerung(t.art) ? t.erklaertAm || null : null },
  };
  return { werte, fehler };
}

/** Bis wann die Erklärung an den Gläubiger muss; null, wenn es keine braucht oder sie abgegeben ist */
export const erklaerenBis = (p: Pick<PfaendungStand, "art" | "zugestelltAm" | "erklaertAm">): string | null =>
  mitErklaerung(p.art) && !p.erklaertAm ? addDays(p.zugestelltAm, 14) : null;

export const pfaendungTitel = (p: Pick<PfaendungStand, "art" | "glaeubiger">): string => `${PFAENDUNG_ARTEN[p.art]}: ${p.glaeubiger}`;

/** „Zugestellt am 5.1.2027, ab Januar 2027. Einbehalten 320,00 € von 1.500,00 €.“ */
export function pfaendungText(p: PfaendungStand): string {
  const zeit = `ab ${formatMonthLabel(p.ab.slice(0, 7))}${p.bis ? ` bis ${formatMonthLabel(p.bis.slice(0, 7))}` : ""}`;
  const offen = p.forderung === null ? "" : p.angerechnet >= p.forderung ? ", erledigt" : `, offen ${formatEuro(p.forderung - p.angerechnet)}`;
  // Nach einer Korrektur kann der Gläubiger schon mehr haben, als die Abrechnungen einbehalten
  const mehr = p.angerechnet > p.einbehalten ? `, ${formatEuro(p.angerechnet - p.einbehalten)} zu viel überwiesen` : "";
  const stand = `Einbehalten ${formatEuro(p.einbehalten)}${p.forderung === null ? "" : ` von ${formatEuro(p.forderung)}`}${mehr}${offen}.`;
  return `${ZUGESTELLT[p.art]} ${formatDate(p.zugestelltAm)}${p.zugestelltUm ? ` um ${p.zugestelltUm} Uhr` : ""}, ${zeit}. ${stand}`;
}
