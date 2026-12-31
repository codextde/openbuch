import {
  BESCHAEFTIGUNGSGRUPPEN,
  type Beschaeftigungsart,
  type Beschaeftigungsgruppe,
  currentMonth,
  formatEuro,
  isValidIban,
  kalenderjahr,
  type Mehrfach,
  nachRegelaltersgrenze,
  sozialversicherungJahr,
  type Versicherung,
  versicherungFehler,
  versicherungImMonat,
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

export type SonderfallFeld =
  | `weitere${number}`
  | `weitereVon${number}`
  | `weitereBis${number}`
  | `weitereEntgelt${number}`
  | "rvAufhebungAm"
  | "rente"
  | "versorgungswerk"
  | "versorgungswerkIban";

/** Monat, für den das Formular rechnet: der laufende, bei späterem Eintritt dessen Monat, soweit Werte vorliegen */
export function rechenmonat(eintritt: string): [jahr: number, monat: number] {
  const { year, month } = currentMonth();
  const [jahr, monat] = eintritt ? [kalenderjahr(eintritt), Number(eintritt.slice(5, 7))] : [year, month];
  return (jahr > year || (jahr === year && monat > month)) && sozialversicherungJahr(jahr) ? [jahr, monat] : [year, month];
}

type FuerVersicherung = Pick<MitarbeiterWerte, "art" | "gruppe" | "rente" | "versorgungswerk" | "geburtsdatum" | "eintritt">;

/** Tag für die Rechnung, solange das Geburtsdatum fehlt: weit vor der Regelaltersgrenze */
const geboren = (w: Pick<MitarbeiterWerte, "geburtsdatum">) => (/^\d{4}-\d{2}-\d{2}$/.test(w.geburtsdatum) ? w.geburtsdatum : "2000-01-01");

/** Versicherung im Monat des Formulars, wenn sie vom Üblichen abweicht */
export const versicherungJetzt = (w: FuerVersicherung): Versicherung | null =>
  versicherungImMonat({ ...w, geburtsdatum: geboren(w) }, ...rechenmonat(w.eintritt));

/** Die Person hat im Monat des Formulars die Regelaltersgrenze hinter sich */
export const imRentenalter = (w: Pick<MitarbeiterWerte, "geburtsdatum" | "eintritt">): boolean => nachRegelaltersgrenze(geboren(w), ...rechenmonat(w.eintritt));

/** Was die Auswahl einer besonderen Beschäftigung voraussetzt */
export const GRUPPEN_HINWEIS: Partial<Record<Beschaeftigungsgruppe, string>> = {
  azubi:
    "Auch für ein duales Studium mit Ausbildungsvertrag. Einen Midijob gibt es in der Ausbildung nicht; bis 325 € im Monat trägt der Betrieb die Beiträge allein.",
  dual: "Duales Studium ohne Ausbildungsvertrag. Mit Ausbildungsvertrag wähle „Auszubildende“. Umlagen für Krankheit und Mutterschaft fallen nicht an.",
  praktikum:
    "Vor oder nach dem Studium oder der Ausbildung und in deren Ordnung vorgeschrieben. Ein freiwilliges Praktikum legst du als Minijob oder als sozialversicherungspflichtig beschäftigt an.",
  zwischenpraktikum:
    "Während des Studiums und in der Studien- oder Prüfungsordnung vorgeschrieben: beitragsfrei, egal wie viel Lohn und Stunden. Leg die Studienbescheinigung und die Ordnung zu den Lohnunterlagen.",
  werkstudent:
    "Ordentlich Studierende mit höchstens 20 Stunden in der Woche während der Vorlesungszeit, alle Jobs zusammen. Bis zur Grenze für Minijobs wähle „Minijob“.",
  schueler: "An einer allgemeinbildenden Schule: ohne Arbeitslosenversicherung. Bis zur Grenze für Minijobs wähle „Minijob“.",
  geschaeftsfuehrung:
    "Geschäftsführung einer GmbH oder UG ohne Beteiligung daran: sozialversicherungspflichtig, ohne Umlage U1. Das Gehalt hat ein eigenes Konto.",
};

type Wahl = Beschaeftigungsart | Beschaeftigungsgruppe;

/** Die Auswahl „Art der Beschäftigung“ steht für Art und Gruppe zusammen */
export const artWahl = (w: Pick<MitarbeiterWerte, "art" | "gruppe">): Wahl => w.gruppe || w.art;

/** Was sich mit der Auswahl ändert; die Besteuerung beginnt mit dem Üblichen der Art */
export function nachArtWahl(wahl: Wahl): Pick<MitarbeiterWerte, "art" | "gruppe" | "pauschal" | "pauschsteuer" | "pauschsteuerSelbst"> {
  const gruppe = wahl in BESCHAEFTIGUNGSGRUPPEN ? (wahl as Beschaeftigungsgruppe) : "";
  const art = gruppe === "" ? (wahl as Beschaeftigungsart) : gruppe === "kurzfristig" ? "minijob" : "beschaeftigt";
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
export function sonderfallLesen(
  w: MitarbeiterWerte,
): Pick<LohnZusatz, "gruppe" | "kurzfristig" | "pauschal" | "pauschsteuerSelbst" | "rente" | "versorgungswerk" | "aktivrenteBestaetigt"> {
  const gruppe = w.art === "ggf" || (w.art === "minijob") !== (w.gruppe === "kurzfristig") ? "" : w.gruppe;
  const pauschal = (gruppe === "kurzfristig" && w.pauschal === 25) || (w.art === "beschaeftigt" && w.pauschal === 20) ? w.pauschal : 0;
  return {
    ...{ gruppe, kurzfristig: w.kurzfristig, pauschal },
    pauschsteuerSelbst: w.pauschsteuerSelbst && besteuerung({ ...w, gruppe, pauschal }) !== "elstam",
    rente: w.rente,
    versorgungswerk: w.art === "beschaeftigt" ? w.versorgungswerk : null,
    aktivrenteBestaetigt: w.art === "beschaeftigt" && w.aktivrenteBestaetigt,
  };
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
  const { rente, versorgungswerk: werk } = sonderfallLesen(w);
  const fehler = versicherungFehler({ ...w, rente, versorgungswerk: werk });
  const amWerk = fehler?.feld === "versorgungswerk" ? `${fehler.meldung}.` : null;
  const ibanFehlt = Boolean(werk?.name && werk.firmenzahler && !werk.iban);
  const { rvAntragAm, rvAufhebungAm } = w.angaben ?? { rvAntragAm: null, rvAufhebungAm: null };
  return {
    ...Object.assign({}, ...(w.angaben?.weitere ?? []).map(weiterePruefen)),
    rente: fehler?.feld === "rente" ? `${fehler.meldung}.` : null,
    versorgungswerk: ibanFehlt ? null : amWerk,
    versorgungswerkIban: ibanFehlt ? amWerk : werk?.iban && !isValidIban(werk.iban) ? "Trag eine gültige IBAN ein." : null,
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
