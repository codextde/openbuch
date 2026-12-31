import type { Cents, SkontoTerm } from "@haben/core";
import type { IbanAmBeleg } from "../bank/index.ts";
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
  /** Diese Hinweise muss die Person bestätigen, sonst geht nichts hinaus: Die Zahlung kann schon unterwegs oder bezahlt sein */
  rueckfragen: string[];
  /** Zahlungen, die gleich aussehen, je mit ihrer Rückfrage */
  paare?: readonly Paar[];
  /** Gehört zum Lohn und ist nur mit dem Recht „Lohn“ zu sehen */
  lohn: boolean;
  /** Ab diesem Tag kann sie schon jemand bezahlt haben */
  seit: string;
  /** Nur diese Quelle: Umbuchung vom gewählten Konto */
  vonKonto: { id: string; name: string } | null;
  nachKontoId: string | null;
  contactId: string | null;
  beleg: Belegangaben | null;
  /** Bei einer Steuer: was dazu schon überwiesen, aber noch nicht zugeordnet ist */
  steuerUnterwegs?: Cents;
}

export interface Paar {
  /** Schlüssel der anderen Zahlung */
  mit: string;
  frage: string;
  /** Die andere ist schon hinausgegangen oder bezahlt; sonst steht sie nur auch in der Liste */
  bezahlt: boolean;
}

export interface Belegangaben {
  documentId: string;
  /** Falsch, wenn er bezahlt wird, bevor er gebucht ist */
  gebucht: boolean;
  /** Rechnungsnummer des Lieferanten, leer ohne */
  nummer: string;
  /** Verwendungszweck ohne eigene Angabe */
  standardzweck: string;
  /** Rechnungsbetrag, schon bezahlt (auch laut E-Rechnung), noch zu zahlen und davon unterwegs */
  gesamt: Cents;
  bezahlt: Cents;
  offen: Cents;
  unterwegs: Cents;
  documentDate: string | null;
  skontoTerms: SkontoTerm[];
  ibanDecisionNeeded: boolean;
  problemImKontakt: boolean;
  /** Nichts mehr zu überweisen, obwohl der Beleg offen ist: Das klärt der Bankabgleich */
  problemImBankabgleich: boolean;
  ibanSource: "kontakt" | IbanAmBeleg | null;
  /** Eine andere als die bevorzugte Bankverbindung des Kontakts */
  weitere: boolean;
  letzte: { erzeugtAm: Date; betrag: Cents } | null;
  /** Der Umsatz, mit dem er schon bezahlt ist und der als Kategorie gebucht ist */
  umhaengen?: string | undefined;
}

/** Ein angelegter Auftrag, für den die Liste gelten soll, als gäbe es ihn noch nicht (auftrag-pruefen.ts) */
export interface Auftragsinhalt {
  transferId: string;
  posten: readonly Auftragsposition[];
}

export interface Auftragsposition {
  key: string;
  art: UeberweisungArt;
  /** Samt abgezogenem Skonto */
  betrag: Cents;
  zweck: string;
  empfaenger: string;
  documentId: string | null;
  ueberweisungId: string | null;
  payslipId: string | null;
  steuer: string | null;
  /** Was beim Anlegen dabeistand; Rückfragen darunter hat die Person bestätigt */
  hinweise: readonly string[];
  /** Zahlungen, denen sie glich und trotz derer sie hinausgehen soll (verschieden.ts) */
  bestaetigt: readonly string[];
}
