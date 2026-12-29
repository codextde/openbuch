import { planKostenartText, type PlanHerkunft, type PlanZeile } from "@haben/core";

/** Wie ein Posten der Planung (#1611) in Zeile, Knopf und Meldung heißt: nach seiner Quelle, ohne eigenen Namen nach der Kostenart */
export const postenName = ({ bezeichnung, kostenart }: Pick<PlanZeile, "bezeichnung" | "kostenart">): string => bezeichnung || planKostenartText(kostenart);

export const HERKUNFT_TEXT: Record<PlanHerkunft, string> = {
  vorjahr: "Bisherige Buchungen",
  dauerbeleg: "Dauerbelege",
  wiederkehrend: "Wiederkehrende Rechnungen",
  afa: "Anlagenverzeichnis",
  darlehen: "Darlehen",
  position: "Eigene Positionen",
  hand: "Von Hand",
};

export const PLAN_NAME_MAX = 60;
