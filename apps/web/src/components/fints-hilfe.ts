import { bankfehlerCodes, bankfehlerHilfe } from "@haben/core";
import type { Schritt } from "./FintsSchritt.tsx";
import type { Meldung } from "./MeldungsListe.tsx";

/** Zu einem Code der Bank, was er bedeutet und was jetzt hilft; andere Fehler erklärt „Stand und Zugang“ */
export function hilfeZu(s: Extract<Schritt, { art: "fertig" }>): Meldung[] {
  const hilfe = s.ok || bankfehlerCodes(s.meldung).length === 0 ? null : bankfehlerHilfe(s.meldung);
  return hilfe ? [{ tone: "info", text: `${hilfe.ursache} ${hilfe.schritt}` }] : [];
}
