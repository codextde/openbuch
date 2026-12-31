import {
  BESCHAEFTIGUNGSGRUPPEN,
  type Beschaeftigungsart,
  type Beschaeftigungsgruppe,
  formatEuro,
  type Mehrfach,
  type WeitereBeschaeftigung,
} from "@haben/core";
import type { LohnZusatz } from "../../server/db/openbuch/lohn.ts";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { MitarbeiterWerte } from "../mitarbeiter-pruefung.ts";
import type { Einordnung } from "./mitarbeiter-zusatz.ts";

/*
 * Sonderfälle im Mitarbeiterformular: besondere Beschäftigungen, weitere Beschäftigungen bei anderen Arbeitgebern und wie der Lohn
 * besteuert wird. Werte und Prüfung neben mitarbeiter-zusatz.ts; die Felder stehen in Sonderfaelle.tsx.
 */

export type SonderfallFeld = `weitere${number}` | `weitereVon${number}` | `weitereBis${number}` | `weitereEntgelt${number}` | "rvAufhebungAm";

type Wahl = Beschaeftigungsart | Beschaeftigungsgruppe;

/** Die Auswahl „Art der Beschäftigung“ steht für Art und Gruppe zusammen */
export const artWahl = (w: Pick<MitarbeiterWerte, "art" | "gruppe">): Wahl => w.gruppe || w.art;

/** Was sich mit der Auswahl ändert; die Besteuerung beginnt mit dem Üblichen der Art */
export function nachArtWahl(wahl: Wahl): Pick<MitarbeiterWerte, "art" | "gruppe" | "pauschal" | "pauschsteuer" | "pauschsteuerSelbst"> {
  const gruppe = wahl in BESCHAEFTIGUNGSGRUPPEN ? (wahl as Beschaeftigungsgruppe) : "";
  const art = gruppe === "" ? (wahl as Beschaeftigungsart) : "minijob";
  return { art, gruppe, pauschal: 0, pauschsteuer: gruppe !== "kurzfristig", pauschsteuerSelbst: false };
}

export type Besteuerung = "elstam" | "pauschsteuer" | "20" | "25";

export const BESTEUERUNG: Record<Besteuerung, string> = {
  pauschsteuer: "Pauschsteuer 2 %, einschließlich Kirchensteuer",
  elstam: "nach den Steuermerkmalen (ELStAM)",
  "20": "pauschal 20 % (§ 40a Abs. 2a EStG)",
  "25": "pauschal 25 % (§ 40a Abs. 1 EStG)",
};

/** Wie sich der Lohn besteuern lässt; mit nur einer Möglichkeit fragt das Formular nicht */
export function besteuerungen(w: Pick<MitarbeiterWerte, "art" | "gruppe" | "pauschal">, mehrfach: Mehrfach | null): Besteuerung[] {
  if (w.gruppe === "kurzfristig") return ["elstam", "25"];
  if (w.art === "minijob") return ["pauschsteuer", "elstam"];
  return w.art === "beschaeftigt" && (mehrfach?.pflicht || w.pauschal === 20) ? ["elstam", "20"] : ["elstam"];
}

export const besteuerung = (w: Pick<MitarbeiterWerte, "art" | "gruppe" | "pauschal" | "pauschsteuer">): Besteuerung =>
  w.pauschal ? `${w.pauschal}` : w.art === "minijob" && w.gruppe !== "kurzfristig" && w.pauschsteuer ? "pauschsteuer" : "elstam";

export const nachBesteuerung = (wahl: Besteuerung): Pick<MitarbeiterWerte, "pauschal" | "pauschsteuer"> => ({
  pauschal: wahl === "20" ? 20 : wahl === "25" ? 25 : 0,
  pauschsteuer: wahl === "pauschsteuer",
});

/** Die Werte der Sonderfälle, wie sie zur Art passen */
export function sonderfallLesen(w: MitarbeiterWerte): Pick<LohnZusatz, "gruppe" | "kurzfristig" | "pauschal" | "pauschsteuerSelbst"> {
  const gruppe = w.art === "minijob" ? w.gruppe : "";
  const pauschal = (gruppe === "kurzfristig" && w.pauschal === 25) || (w.art === "beschaeftigt" && w.pauschal === 20) ? w.pauschal : 0;
  return { gruppe, kurzfristig: w.kurzfristig, pauschal, pauschsteuerSelbst: w.pauschsteuerSelbst && besteuerung({ ...w, gruppe, pauschal }) !== "elstam" };
}

export const NEUE_WEITERE: WeitereBeschaeftigung = { arbeitgeber: "", art: "minijob", von: "", bis: null, entgelt: 0, arbeitstage: null, kvFrei: null };

function weiterePruefen(w: WeitereBeschaeftigung, i: number): FieldErrors<SonderfallFeld> {
  return {
    [`weitere${i}`]: w.arbeitgeber.trim() ? null : "Trag den Arbeitgeber ein.",
    [`weitereVon${i}`]: w.von ? null : "Wähle den Beginn.",
    [`weitereBis${i}`]: w.bis && w.bis < w.von ? "Wähle einen Tag ab dem Beginn." : w.art === "kurzfristig" && !w.bis ? "Wähle das Ende." : null,
    [`weitereEntgelt${i}`]: w.art !== "kurzfristig" && w.entgelt <= 0 ? "Trag das übliche Entgelt im Monat ein, etwa 300,00." : null,
  } as FieldErrors<SonderfallFeld>;
}

export function sonderfallPruefen(w: MitarbeiterWerte): Partial<FieldErrors<SonderfallFeld>> {
  if (w.art === "ggf") return {};
  const { rvAntragAm, rvAufhebungAm } = w.angaben ?? { rvAntragAm: null, rvAufhebungAm: null };
  return {
    ...Object.assign({}, ...(w.angaben?.weitere ?? []).map(weiterePruefen)),
    rvAufhebungAm: rvAufhebungAm && rvAntragAm && rvAufhebungAm < rvAntragAm ? "Wähle einen Tag nach dem Antrag auf Befreiung." : null,
  };
}

/** Was das Entgelt zusammen mit den weiteren Beschäftigungen bedeutet */
export function mehrfachEinordnung(
  w: Pick<MitarbeiterWerte, "art" | "monatsgehalt" | "sonderzahlungen">,
  m: Mehrfach,
  { grenze, oben }: { grenze: number; oben: number },
): Einordnung {
  const eigenes = w.monatsgehalt + Math.round(w.sonderzahlungen / 12);
  const insgesamt = m.andere.reduce((s, n) => s + n, eigenes);
  if (m.nichtRechenbar && (w.art !== "minijob" || eigenes <= grenze)) return { ton: "warn", uebergangsbereich: false, text: m.nichtRechenbar };
  if (w.art === "minijob") {
    if (eigenes > grenze)
      return {
        ton: "warn",
        uebergangsbereich: false,
        text: `Mehr als ${formatEuro(grenze)} im Monat sind kein Minijob. Wähle „Sozialversicherungspflichtig beschäftigt“.`,
      };
    return {
      ton: m.pflicht ? "warn" : "info",
      uebergangsbereich: false,
      text: m.pflicht ? `${m.text} Wähle „Sozialversicherungspflichtig beschäftigt“.` : m.text,
    };
  }
  if (eigenes <= grenze && !m.pflicht) return { ton: "warn", uebergangsbereich: false, text: `${m.text} Wähle „Minijob“.` };
  return { ton: "info", uebergangsbereich: insgesamt <= oben, text: m.text };
}
