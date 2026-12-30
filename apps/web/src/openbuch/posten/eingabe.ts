import { type DarlehenLaufzeit, formatDecimal, type FreieArt, parseEuro, parsePercent, POSTEN_ARTEN } from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { PostenEingabe } from "../../server/modules/posten/index.ts";

/** Eingaben des Formulars „Posten anlegen“; Beträge und Zinssatz als Text */
export interface PostenForm {
  art: FreieArt;
  bezeichnung: string;
  partner: string;
  beginn: string;
  ende: string;
  betrag: string;
  laufzeit: DarlehenLaufzeit;
  zinssatz: string;
  notiz: string;
  /** Schon offen, bevor OpenBuch die Buchhaltung führte */
  schonOffen: boolean;
  offen: string;
  offenAm: string;
  /** Nur bei Posten ohne feste Seite: ob der Betrieb schuldet */
  schuldet: boolean;
}

/** Belege des Lieferanten, mit dem der Posten besteht, stehen vorn */
export const belegeZuerst = <T extends { name: string }>(belege: readonly T[], partner: string): T[] => {
  const seiner = (b: T) => Number(partner !== "" && b.name.startsWith(partner));
  return belege.toSorted((a, b) => seiner(b) - seiner(a));
};

export const leererPosten = (art: FreieArt, heute: string): PostenForm => ({
  ...{ art, bezeichnung: "", partner: "", beginn: heute, ende: "", betrag: "", laufzeit: "bis5", zinssatz: "", notiz: "" },
  ...{ schonOffen: false, offen: "", offenAm: heute, schuldet: true },
});

type Gespeichert = Omit<PostenForm, "ende" | "betrag" | "zinssatz" | "schonOffen" | "offen" | "offenAm" | "schuldet"> & {
  ende: string | null;
  betrag: number | null;
  zinssatz: number | null;
};

export const formAus = (p: Gespeichert): PostenForm => ({
  ...leererPosten(p.art, p.beginn),
  ...{ bezeichnung: p.bezeichnung, partner: p.partner, laufzeit: p.laufzeit, notiz: p.notiz },
  ende: p.ende ?? "",
  betrag: p.betrag === null ? "" : formatDecimal(p.betrag),
  zinssatz: p.zinssatz === null ? "" : (p.zinssatz / 100).toLocaleString("de-DE"),
});

const betragFehler = (text: string, pflicht: boolean): string | null => {
  if (text.trim() === "") return pflicht ? "Der Betrag fehlt." : null;
  const cents = parseEuro(text);
  return cents === null || cents <= 0 ? "Schreib den Betrag wie 1.500,00." : null;
};

export function postenFehler(f: PostenForm): FieldErrors<"bezeichnung" | "ende" | "betrag" | "zinssatz" | "offen"> {
  const satz = f.zinssatz.trim() === "" ? 0 : parsePercent(f.zinssatz);
  return {
    bezeichnung: f.bezeichnung.trim() === "" ? "Gib dem Posten einen Namen." : null,
    ende: f.ende !== "" && f.ende < f.beginn ? "Das Ende liegt vor dem Beginn." : null,
    betrag: betragFehler(f.betrag, false),
    zinssatz: POSTEN_ARTEN[f.art].zinsen && satz === null ? "Schreib den Zinssatz wie 4,5." : null,
    offen: f.schonOffen ? betragFehler(f.offen, true) : null,
  };
}

/** Eingaben für den Server; nur nach `postenFehler` ohne Fehler */
export const postenEingabe = (id: string, f: PostenForm): PostenEingabe => ({
  ...{ id, art: f.art, bezeichnung: f.bezeichnung, partner: f.partner, beginn: f.beginn, notiz: f.notiz },
  ende: f.ende || null,
  betrag: parseEuro(f.betrag) || null,
  laufzeit: f.art === "gesellschafterdarlehen" ? f.laufzeit : "ohne",
  zinssatz: POSTEN_ARTEN[f.art].zinsen && f.zinssatz.trim() !== "" ? parsePercent(f.zinssatz) : null,
});

export const uebernahme = (f: PostenForm): { datum: string; betrag: number } | null =>
  f.schonOffen ? { datum: f.offenAm, betrag: (parseEuro(f.offen) ?? 0) * (f.schuldet ? 1 : -1) } : null;
