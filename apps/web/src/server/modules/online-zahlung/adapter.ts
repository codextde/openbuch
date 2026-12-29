import type { Cents } from "@haben/core";
import type { Zahlungsanbieter } from "../../db/openbuch/online-zahlung.ts";

/*
 * Vertrag zwischen den Online-Zahlungen und einem Zahlungsdienstleister. Die Seite zum Bezahlen gehört dem Anbieter; OpenBuch
 * legt nur eine Zahlung an und fragt nach ihrem Stand. Eine Meldung des Anbieters ist nie mehr als ein Anstoß, diesen Stand
 * selbst zu holen: Bezahlt ist, was der Anbieter auf die eigene Frage mit dem eigenen Zugang antwortet.
 */

/** Feld des Zugangs; alle liegen verschlüsselt in der Datenbank und kommen nie zurück in den Browser */
export interface ZugangFeld {
  name: string;
  label: string;
  hint: string;
  optional?: true;
}

export interface Kontostand {
  /** Kennung des Kontos, dieselbe wie beim Abruf der Umsätze, wo der Anbieter sie nennt */
  accountId: string;
  accountName: string;
  keyHint: string;
  /** Kürzel der aktiven Zahlungsarten */
  methods: string[];
  /** Was beim Prüfen auffiel, etwa fehlende Rechte mit ihrer Folge */
  notes: string[];
}

export interface Zahlauftrag {
  /** Kennung der Zahlung in OpenBuch, zugleich der Schlüssel gegen doppeltes Anlegen */
  id: string;
  betrag: Cents;
  rechnungId: string;
  nummer: string;
  /** Rechnungsnummer, ab der zweiten Zahlung zur selben Rechnung mit Zähler */
  kennung: string;
  bezeichnung: string;
  sprache: "de" | "en";
  /** Seite, auf die der Anbieter den Kunden zurückschickt; sie nennt den Kundenlink nicht */
  zurueck: string;
  /** Adresse für Meldungen des Anbieters; null, wenn die Instanz keine öffentliche hat */
  meldung: string | null;
  ablauf: Date;
}

export interface Zahlstand {
  status: "offen" | "in_bearbeitung" | "bezahlt" | "fehlgeschlagen" | "abgelaufen";
  /** Seite zum Bezahlen, solange die Zahlung offen ist */
  url: string | null;
  /** Betrag beim Anbieter in Cent, null wenn er keinen nennt */
  betrag: Cents | null;
  waehrung: string | null;
  methode: string;
  /** Kennung des Umsatzes im Konto des Anbieters; kommt bei manchen erst kurz nach der Zahlung */
  buchung: string | null;
  /** Erstattet oder vom Kunden zurückgebucht, in Cent */
  erstattet: Cents;
  grund: string;
  bezahltAm: Date | null;
}

export type Meldung =
  /** Unterschrift fehlt oder stimmt nicht */
  | { art: "ungueltig" }
  /** Echt, aber für keine Zahlung */
  | { art: "egal" }
  /** Anlass, nach dieser Zahlung zu fragen */
  | { art: "zahlung"; ref: string };

export interface ZahlAdapter<Zugang = unknown> {
  provider: Zahlungsanbieter;
  name: string;
  /** Wo der Zugang entsteht */
  link: { url: string; text: string };
  anleitung: string;
  felder: ZugangFeld[];
  /** Ob der Zugang ein Geheimnis für die Unterschrift der Meldungen enthält oder der Anbieter keines braucht */
  meldungen(zugang: Zugang): boolean;
  /** Prüft die Eingabe; leere Felder behalten den gespeicherten Wert. Wirft einen UserError mit dem Feld */
  zugangAus(eingabe: Record<string, string>, bisher: Zugang | null): Zugang;
  zugangLesen(text: string): Zugang;
  pruefen(zugang: Zugang): Promise<Kontostand>;
  /** Zweimal mit derselben Kennung ergibt dieselbe Zahlung */
  anlegen(zugang: Zugang, auftrag: Zahlauftrag): Promise<{ ref: string; url: string }>;
  /** `einziehen`: Hat der Kunde bei einem Anbieter mit zwei Schritten zugestimmt, zieht OpenBuch den Betrag jetzt ein */
  stand(zugang: Zugang, ref: string, einziehen: boolean): Promise<Zahlstand>;
  /** Beendet eine offene Zahlung; true, wenn danach sicher niemand mehr über sie zahlen kann */
  abbrechen(zugang: Zugang, ref: string): Promise<boolean>;
  /** `bekannt` sagt, ob OpenBuch zu dieser Kennung eine Zahlung hat; ohne sie fragt der Adapter niemanden */
  meldung(zugang: Zugang, headers: Headers, body: string, bekannt: (ref: string) => Promise<boolean>): Promise<Meldung>;
}
