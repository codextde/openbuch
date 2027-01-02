import type { FintsTestbankExtras } from "./testbank-extras.ts";
import type { FintsTestbankZahlungen, FintsTestbankZahlungsstand } from "./testbank-zahlungen.ts";

/* Einstellungen, Zustand und Anfragen der nachgebauten Bank (testbank.ts) */

export interface FintsTestbankUmsatz {
  /** YYYY-MM-DD */
  tag: string;
  /** Betrag mit Komma, negativ für Abgänge: "100,00", "-49,99" */
  betrag: string;
  name: string;
  iban?: string;
  zweck: string;
  ref: string;
}

export interface FintsTestbankKonto {
  iban: string;
  nummer: string;
  name: string;
  waehrung?: string;
}

export interface FintsTestbankOptionen extends FintsTestbankExtras {
  produktId: string;
  blz?: string;
  bankname?: string;
  benutzer?: string;
  pin?: string;
  tan?: string;
  konten?: FintsTestbankKonto[];
  umsaetze?: Record<string, FintsTestbankUmsatz[]>;
  /** Zahlungsaufträge, die sie annimmt (testbank-zahlungen.ts); ohne Angabe keine */
  zahlungen?: FintsTestbankZahlungen;
  port?: number;
}

export interface FintsTestbankAnfrage {
  segmente: string[];
  produktId?: string;
  pin?: string;
  tan?: string;
  /** TAN-Prozess aus HKTAN: 4 beim Auftrag, 2 mit TAN, S als Statusabfrage bei der Freigabe in der App */
  tanProzess?: string;
  /** Sicherheitsfunktion aus HNSHK: 999 ohne Verfahren, sonst das gewählte TAN-Verfahren */
  verfahren?: number;
  iban?: string;
  von?: string;
  bis?: string;
}

export interface FintsTestbank {
  url: string;
  zustand: {
    /** Angenommene PINs; zwei, wenn nach einem Wechsel ein Dialog mit der alten noch weiterlaufen soll */
    pins: string[];
    /** Die nächste Anmeldung mit TAN-Verfahren verlangt eine TAN */
    scaBeiAnmeldung: boolean;
    /** Der nächste Umsatzabruf verlangt eine TAN */
    scaBeiUmsaetzen: boolean;
    /** pushTAN: In der App freigegeben */
    freigegeben: boolean;
    /**
     * pushTAN wie die Consorsbank mit ihrer App (Speicherstadt/haben#654, python-fints#218): Die Anmeldung verlangt eine TAN aus
     * der App zum Eintippen (0030 ohne 3955), obwohl die BPD das Verfahren als entkoppelt führen; eine Statusabfrage dazu
     * (HKTAN Prozess S) lehnt sie mit 9010 ab und bricht den Dialog ab (9800)
     */
    appTanEintippen: boolean;
    /**
     * Wie die Consorsbank (Speicherstadt/haben#654, python-fints#218): HIPINS führt den Umsatzabruf ohne TAN (HKKAZ:N), einen
     * Abruf ohne HKTAN lehnt sie aber mit 9075 ab. Gilt für die BPD der nächsten ersten Synchronisierung.
     */
    umsatzTanVerschwiegen: boolean;
    /** Antwortet mit HTTP 503 */
    nichtErreichbar: boolean;
    /** chipTAN optisch: Challenge HHD_UC, die neben dem Text in der TAN-Anfrage steht (flickercode.ts) */
    flickercode: string | null;
    /** Wiederholt eine abgelehnte PIN im Text der Ablehnung */
    pinImText: boolean;
    /** HKKAZ: liefert alle Umsätze, auch die vor dem angefragten Tag (Speicherstadt/haben#4626) */
    liefertAlles: boolean;
    /** HKKAZ: :61: ohne Kundenreferenz, die SWIFT MT940 verlangt (sonst NONREF); lib-fints kann das MT940 dann nicht lesen */
    mt940Unlesbar: boolean;
    /**
     * Die BPD und das UPD der nächsten ersten Synchronisierung bieten neben HKKAZ auch HKCAZ an (HICAZS, HKCAZ:1): lib-fints ruft
     * dann CAMT ab, die XML je IBAN steht in `camtXml`, eine Nachricht je Eintrag (je Buchungstag)
     */
    camt: boolean;
    camtXml: Record<string, string[]>;
    /** HKCAZ: Nachrichten je IBAN im eigenen Feld für nicht gebuchte camt-Umsätze */
    camtNichtGebucht: Record<string, string[]>;
    /** HKCAZ: jede Nachricht (auch die nicht gebuchte) in einem eigenen HICAZ, wie bei einer Antwort in mehreren Teilen (3040 mit Aufsetzpunkt) */
    camtGeteilt: boolean;
    /** Ausgeführte Zahlungsaufträge und bestellte Störungen */
    zahlungen: FintsTestbankZahlungsstand;
    anfragen: FintsTestbankAnfrage[];
  };
  /** Hält die nächste Anfrage zurück, bis `freigeben` sie beantworten lässt; `gefragt` wartet, bis sie da ist */
  naechsteAnhalten(): { gefragt: Promise<void>; freigeben: () => void };
  schliessen(): Promise<void>;
}
