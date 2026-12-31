import { type AnlassArt, datumText, type SvAnlass } from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";

/* Anlässe für Meldungen in Worten und die Prüfung des Dialogs */

export const ANLASS_ARTEN: Record<AnlassArt, { name: string; von: string; hilfe: string }> = {
  leistung: {
    name: "Krankengeld, Mutterschaftsgeld oder andere Leistung",
    von: "Erster Tag ohne Lohn",
    hilfe: "Kürzt Gehalt und Sozialversicherungstage. Unterbrechung melden, sobald ein voller Kalendermonat ohne Lohn ist",
  },
  elternzeit: {
    name: "Elternzeit",
    von: "Erster Tag",
    hilfe: "Kürzt Gehalt und Sozialversicherungstage. Beginn und Ende gehen an die Krankenkasse, dazu die Unterbrechung ohne Lohn",
  },
  unbezahlt: {
    name: "Unbezahlt frei",
    von: "Erster Tag ohne Lohn",
    hilfe: "Kürzt das Gehalt. Dauert es länger als einen Monat, endet die Versicherung danach mit einer Abmeldung",
  },
  dienst: {
    name: "Freiwilliger Wehrdienst oder Dienstpflicht",
    von: "Erster Tag ohne Lohn",
    hilfe: "Kürzt Gehalt und Sozialversicherungstage. Unterbrechung melden, sobald ein voller Kalendermonat ohne Lohn ist",
  },
  systemwechsel: {
    name: "Wechsel des Abrechnungsprogramms",
    von: "Erster Tag im neuen Programm",
    hilfe: "Freiwillig: Abmeldung mit Grund 36 und Anmeldung mit Grund 13",
  },
  insolvenz: {
    name: "Insolvenz",
    von: "Tag der Insolvenz oder Freistellung",
    hilfe: "Kommt aus „Lohn beenden oder umziehen“",
  },
  a1: {
    name: "Arbeit im EU-Ausland (A1-Bescheinigung)",
    von: "Erster Tag",
    hilfe: "Auch für kurze Dienstreisen; dazu gehören Island, Liechtenstein, Norwegen, die Schweiz und das Vereinigte Königreich",
  },
};

/** Was der Dialog anbietet; die Insolvenz trägst du unter „Lohn beenden oder umziehen“ ein */
export type AnlassWahl = Exclude<AnlassArt, "insolvenz">;

export interface AnlassTexte {
  employeeId: string;
  art: AnlassWahl;
  von: string;
  bis: string;
  arbeitet: boolean;
  staat: string;
  stelle: string;
  anschrift: string;
}

export function anlassFehler(t: AnlassTexte): FieldErrors<"employeeId" | "von" | "bis" | "staat"> {
  return {
    employeeId: t.employeeId ? null : "Wähl die Person.",
    von: t.von ? null : "Trag den ersten Tag ein.",
    bis: t.bis && t.bis < t.von ? "Der letzte Tag liegt vor dem ersten." : t.art === "a1" && !t.bis ? "Trag den letzten Tag ein." : null,
    staat: t.art === "a1" && !t.staat.trim() ? "Nenn den Staat." : null,
  };
}

export function anlassText(a: Pick<SvAnlass, "art" | "von" | "bis" | "angaben">): string {
  if (a.art === "systemwechsel") return `ab ${datumText(a.von)}`;
  if (a.art === "insolvenz") return a.angaben.freigestellt ? `freigestellt ab ${datumText(a.von)}` : `ab ${datumText(a.von)}, arbeitet weiter`;
  const zeit = a.bis ? `${datumText(a.von)} bis ${datumText(a.bis)}` : `seit ${datumText(a.von)}, Ende offen`;
  return [zeit, a.angaben.staat, a.angaben.arbeitet && "mit Teilzeit im Betrieb"].filter(Boolean).join(", ");
}
