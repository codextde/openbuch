import type { Cents } from "@haben/core";
import type { AbgleichErgebnis } from "@haben/import";

/* Schritte beim Senden, wie der Browser sie sieht: PIN, Namensabgleich, Freigabe, Ergebnis */

export interface AbgleichPosten {
  endToEndId: string;
  empfaenger: string;
  iban: string;
  betrag: Cents;
  ergebnis: AbgleichErgebnis;
  nameLautBank: string | null;
  grund: string | null;
  /** „Diesen Namen übernehmen“ geht: an der Überweisung, am Kontakt oder beim Zahlungsweg der Steuer */
  uebernehmbar: boolean;
}

export interface Abgleichsergebnis {
  posten: AbgleichPosten[];
  hinweis: string | null;
}

export type Zahlungsschritt =
  | { art: "fertig"; stand: "angenommen" | "abgelehnt" | "unklar" | "vorbereitet"; meldung: string; abgleich: Abgleichsergebnis | null }
  | { art: "pin"; vorgang: string; login: string; bank: string; host: string }
  | {
      art: "tan";
      vorgang: string;
      text: string;
      entkoppelt: boolean;
      bild: string | null;
      flicker: string | null;
      hinweis: string | null;
      abgleich: Abgleichsergebnis | null;
    }
  | { art: "abgleich"; vorgang: string; abgleich: Abgleichsergebnis };
