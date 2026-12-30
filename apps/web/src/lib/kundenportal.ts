import type { Cents } from "@haben/core";

/* Was die öffentliche Seite eines Kundenlinks bekommt und schickt. Nur hier genannte Angaben verlassen den Server. */

export type PortalSprache = "de" | "en";

export type PortalArt = "angebot" | "auftragsbestaetigung" | "lieferschein" | "rechnung" | "mahnung";

export type PortalStatus =
  | "offen"
  | "teilbezahlt"
  | "ueberfaellig"
  /** Eine Online-Zahlung läuft noch */
  | "unterwegs"
  | "bezahlt"
  | "storniert"
  | "ersetzt"
  | "abgelaufen"
  | "angenommen"
  | "abgelehnt"
  | "widerrufen";

export interface PortalDatei {
  /** Teil der Adresse hinter dem Token */
  key: string;
  name: string;
  art: "pdf" | "xml" | "anhang";
  size: number | null;
}

export interface PortalBeleg {
  art: PortalArt;
  titel: string;
  nummer: string;
  datum: string;
  sprache: PortalSprache;
  waehrung: string;
  status: PortalStatus | null;
  /** Gesamtbetrag in der Währung des Belegs; null, wo keiner zählt (Lieferschein) */
  betrag: Cents | null;
  /** Noch zu zahlen; null, wenn nichts offen ist oder der Betrag nicht in Euro steht */
  offen: Cents | null;
  /** Sicherheitseinbehalt, der erst später fällig wird und in `offen` fehlt */
  einbehalt?: { betrag: Cents; faellig: string } | null;
  /** Gültig bis (Angebot) oder zahlbar bis (Rechnung, Mahnung) */
  frist: string | null;
  skonto: { bis: string; satz: number; abzug: Cents; betrag: Cents }[];
  kunde: string;
}

export interface PortalAnbieter {
  name: string;
  anschrift: string[];
  telefon: string;
  email: string;
  website: string;
  /** Register, Geschäftsführung und USt-IdNr. für die Anbieterkennzeichnung (§ 5 DDG) */
  angaben: string[];
  impressum: string;
  datenschutz: string;
  logo: boolean;
  /** Farbe der Marke mit lesbarer Schrift darauf; null = die der Oberfläche */
  farbe: { flaeche: string; schrift: string } | null;
}

export interface PortalPosition {
  nummer: string;
  text: string;
  detail: string;
  menge: string;
  /** null, wenn der Preis auf dem Angebot nicht für sich steht */
  betrag: Cents | null;
}

/** Eine wählbare Position: optional, oder eine Variante zu `gruppe` (Positionsnummer der Hauptposition) */
export interface PortalWahl extends PortalPosition {
  position: number;
  gruppe: number | null;
}

/** Der Auftrag nach der Auswahl, wie ihn der Server rechnet */
export interface PortalAuftrag {
  auswahl: number[];
  positionen: PortalPosition[];
  /** Gesamtrabatt des Angebots, 0 ohne */
  rabatt: Cents;
  netto: Cents;
  steuer: Cents;
  gesamt: Cents;
  laufend: { titel: string; gesamt: Cents; bedingungen: string } | null;
}

export type PortalKundenart = "privat" | "unternehmen";

export interface PortalAntwort {
  art: "angenommen" | "abgelehnt";
  name: string;
  am: Date;
  weg: "online" | "vor_ort";
  /** Bestätigung mit der Seite über die Annahme zum Herunterladen */
  pdf: boolean;
}

export interface PortalAngebot {
  wahl: PortalWahl[];
  auftrag: PortalAuftrag;
  /** Beträge der Positionen ohne oder mit Umsatzsteuer */
  preise: "netto" | "brutto";
  /** null: Der Kunde sagt es selbst */
  kundenart: PortalKundenart | null;
  /** Kennung der gezeigten Fassung; die Annahme nennt sie wieder */
  agb: string | null;
  widerruf: string | null;
  /** Ob sich das Angebot hier beantworten lässt; `hinweis` sagt warum nicht */
  annehmbar: { privat: boolean; unternehmen: boolean };
  ablehnbar: boolean;
  antwort: PortalAntwort | null;
  /** Online geschlossener Vertrag eines Verbrauchers (§ 356a BGB) */
  widerrufbar: boolean;
  widerrufen: { am: Date; umfang: string }[];
}

/** Online bezahlen, was auf der Rechnung offen ist */
export type PortalZahlung =
  | {
      art: "moeglich";
      betrag: Cents;
      skonto: { abzug: Cents; bis: string } | null;
      raten: { von: number; nummern: number[] } | null;
      /** Was insgesamt noch zu zahlen ist, nach Abzug von `eingegangen` */
      offen: Cents;
      /** Schon online bezahlt, aber noch nicht gebucht, etwa die erste Rate */
      eingegangen: { betrag: Cents; am: Date | null }[];
      /** Der letzte Versuch ist gescheitert */
      gescheitert: boolean;
      anbieter: { provider: string; name: string; methods: string[] }[];
    }
  | { art: "in_bearbeitung"; betrag: Cents; am: Date | null }
  /** Eingegangen, aber noch nicht gebucht; `offen` ist, was danach noch zu zahlen bleibt */
  | { art: "bezahlt"; betrag: Cents; am: Date | null; offen: Cents };

export interface PortalAnsicht {
  beleg: PortalBeleg;
  anbieter: PortalAnbieter;
  dateien: PortalDatei[];
  angebot: PortalAngebot | null;
  zahlung: PortalZahlung | null;
  gueltigBis: Date;
}

export type PortalSeite =
  /** Für jedes Token gleich, ohne Blick in die Datenbank */
  { art: "zu"; frage: "plz" | "code"; impressum: string; datenschutz: string } | { art: "abgelaufen" } | { art: "offen"; ansicht: PortalAnsicht };

export const portalPfad = (token: string, teil = "") => `/api/k/${token}${teil ? `/${teil}` : ""}`;

/** Unterschrift als Linienzüge in einem Feld aus Pixeln */
export interface PortalUnterschrift {
  breite: number;
  hoehe: number;
  striche: [number, number][][];
}

export interface AnnahmeEingabe {
  auswahl: number[];
  /** Gesamtbetrag, den die Seite gezeigt hat; weicht er ab, nimmt der Server nichts an */
  gesamt: number;
  name: string;
  email: string;
  ort: string;
  kundenart: PortalKundenart;
  sofortBeginnen: boolean;
  unterschrift: PortalUnterschrift | null;
  agb: string | null;
  widerruf: string | null;
}
