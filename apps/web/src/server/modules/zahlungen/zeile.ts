import type { Cents, SkontoTerm } from "@haben/core";
import type { UeberweisungArt } from "../../db/openbuch/zahlungen.ts";

/** Eine Zeile unter „Vorbereitet“: was zu überweisen ist, gleich woher sie kommt */
export interface Zahlungszeile {
  /** „beleg:<id>“, „lohn:<id>“, „steuer:<Schlüssel>“, sonst „frei:<id>“ oder „eigen:<id>“ */
  key: string;
  art: UeberweisungArt;
  /** Zeile in openbuch_ueberweisungen, wenn es dazu eine gibt */
  id: string | null;
  titel: string;
  untertitel: string;
  empfaenger: string;
  iban: string | null;
  bic: string;
  zweck: string;
  notiz: string;
  /** Fälligkeit bzw. gewünschter Termin */
  faellig: string | null;
  /** Vorschlag für das Ausführungsdatum, wenn jede Überweisung ihren eigenen Termin behält */
  ausfuehrung: string | null;
  betrag: Cents;
  problem: string | null;
  hinweise: { text: string; ernst: boolean }[];
  /** Nur diese Quelle: Umbuchung vom gewählten Konto */
  vonKonto: { id: string; name: string } | null;
  nachKontoId: string | null;
  contactId: string | null;
  beleg: Belegangaben | null;
  /** Bei einer Steuer: was dazu schon überwiesen, aber noch nicht zugeordnet ist */
  steuerUnterwegs?: Cents;
}

export interface Belegangaben {
  documentId: string;
  /** Rechnungsbetrag, schon bezahlt, noch offen und davon unterwegs */
  gesamt: Cents;
  bezahlt: Cents;
  offen: Cents;
  unterwegs: Cents;
  documentDate: string | null;
  skontoTerms: SkontoTerm[];
  ibanDecisionNeeded: boolean;
  problemImKontakt: boolean;
  ibanSource: "kontakt" | "e-rechnung" | null;
  /** Eine andere als die bevorzugte Bankverbindung des Kontakts */
  weitere: boolean;
  letzte: { erzeugtAm: Date; betrag: Cents } | null;
}
