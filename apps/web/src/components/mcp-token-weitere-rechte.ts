import type { TokenScope } from "../server/modules/mcp/index.ts";

export interface ErweitertesRecht {
  scope: TokenScope;
  label: string;
  /** Kurzname für die Statuszeile im zugeklappten Abschnitt */
  kurz: string;
  /** Kompakte Anzeige in der Liste bestehender Tokens */
  zeilenLabel: string;
  hint: string;
  /** Leserecht, das dieses Recht einschließt (IMPLIED in server/modules/mcp/tokens.ts); die Matrix zeigt es an */
  liest?: TokenScope;
  /** Überschrift über zusammengehörigen Rechten, die in der Liste nacheinander stehen */
  gruppe?: string;
}

/** Kritischere oder quellenbezogene Rechte, im EinklappAbschnitt abgesetzt von den Standard-Bereichen */
export const ERWEITERTE_RECHTE: readonly ErweitertesRecht[] = [
  {
    scope: "haben:bankabruf",
    label: "Bankabruf starten (KI-Assistent)",
    kurz: "Bankabruf",
    zeilenLabel: "Bankabruf",
    liest: "haben:lesen",
    hint: "Holt neue Umsätze wie „Jetzt abrufen“ unter Bank. TANs und Zugangsdaten gibst du nur in Haben ein, zuordnen und buchen kann der Assistent nicht.",
  },
  {
    scope: "haben:kontakte",
    label: "Kontakte anlegen und ändern (KI-Assistent)",
    kurz: "Kontakte (KI)",
    zeilenLabel: "Kontakte",
    liest: "haben:lesen",
    hint: "Name, Anschrift, E-Mail, Telefon und USt-IdNr. Bankverbindung, Steuer und Zahlungsziel ändert der Assistent nicht.",
  },
  {
    scope: "haben:artikel",
    label: "Artikel anlegen und ändern (KI-Assistent)",
    kurz: "Artikel (KI)",
    zeilenLabel: "Artikel",
    liest: "haben:lesen",
    hint: "Bezeichnung, Beschreibung, Einheit, Preis und Steuersatz im Katalog.",
  },
  {
    scope: "haben:auftraege",
    label: "Aufträge vorbereiten (KI-Assistent)",
    kurz: "Aufträge (KI)",
    zeilenLabel: "Aufträge",
    liest: "haben:lesen",
    hint: "Bereitet Auftragsbestätigungen zum Prüfen vor und legt Entwürfe für Lieferscheine an. Festschreiben kannst nur du.",
  },
  {
    scope: "haben:belege",
    label: "Belege ergänzen (KI-Assistent)",
    kurz: "Belege (KI)",
    zeilenLabel: "Belege",
    liest: "haben:lesen",
    hint: "Ergänzt Kategorie, Notiz, Angaben und Positionen ungebuchter Belege und erstellt Links zum Hochladen neuer. Buchen kannst nur du.",
  },
  {
    scope: "haben:lohn",
    label: "Lohn lesen (KI-Assistent)",
    kurz: "Lohn (KI)",
    zeilenLabel: "Lohn",
    liest: "haben:lesen",
    hint: "Mitarbeiter mit Namen und Stand ihrer Abrechnung, Meldungen zur Sozialversicherung und Namen in Fristen. Beträge je Person liest der Assistent nicht.",
  },
  {
    scope: "rechnungen:festschreiben",
    label: "Entwürfe festschreiben & versenden",
    kurz: "Festschreiben",
    zeilenLabel: "Rechnungen: Festschreiben",
    liest: "rechnungen:lesen",
    hint: "Schreibt bereits bezahlte Entwürfe einer gewählten Quelle samt Buchung fest, unbezahlte nur mit dem Haken dafür, und versendet sie auf Wunsch per E-Mail; Abschlags- und Schlussrechnung, Storno und Korrektur bleiben in Haben.",
  },
  {
    scope: "rechnungen:mahnen",
    label: "Rechnungen mahnen",
    kurz: "Mahnen",
    zeilenLabel: "Rechnungen: Mahnen",
    liest: "rechnungen:lesen",
    hint: "Mahnt überfällige Rechnungen der gewählten Quelle wie unter Mahnwesen und versendet die Mahnung auf Wunsch per E-Mail; bucht nichts. Liegt im Bankabgleich ein passender Eingang, mahnt Haben nicht.",
  },
  {
    scope: "rechnungen:stornieren",
    label: "Rechnungen stornieren und korrigieren",
    kurz: "Stornieren",
    zeilenLabel: "Rechnungen: Stornieren",
    liest: "rechnungen:lesen",
    hint: "Storniert festgeschriebene Rechnungen der gewählten Quelle und legt Korrekturen dazu an oder schreibt sie gleich fest, samt Gegenbuchung; mit „alle Quellen“ auch Korrekturen ohne Rechnung. Rückgängig machen lässt sich das nicht.",
  },
  {
    scope: "angebote:festschreiben",
    label: "Angebote festschreiben und beantworten",
    kurz: "Angebote",
    zeilenLabel: "Angebote: Festschreiben",
    liest: "angebote:lesen",
    hint: "Schreibt Angebotsentwürfe mit Nummer und PDF fest und trägt ein, ob der Kunde angenommen oder abgelehnt hat; bucht nichts.",
  },
  {
    scope: "lieferscheine:festschreiben",
    label: "Lieferscheine festschreiben",
    kurz: "Lieferscheine",
    zeilenLabel: "Lieferscheine: Festschreiben",
    liest: "lieferscheine:lesen",
    hint: "Schreibt Lieferschein-Entwürfe der gewählten Quelle mit Nummer und PDF fest; bucht nichts. Storno und Korrektur sowie Lieferscheine zu stornierten Rechnungen bleiben in Haben.",
  },
  {
    scope: "rechnungen:extern",
    label: "Fremdrechnungen einliefern",
    kurz: "Fremdrechnungen",
    zeilenLabel: "Rechnungen: Fremdsystem",
    hint: "Liefert Ausgangsrechnungen und Stornos aus einem Fremdsystem ein und meldet, wann sie versendet wurden; übernommen und gebucht wird in Haben. Liest alle Einträge zum Übernehmen mit Dateiname und Stand, auch die aus Postfach, Belegen und dem Hochladen, außerdem die nächste Rechnungsnummer und die letzte in Haben vergebene mit Datum, je Jahr, beim Zähler je Kunde für einzelne Kunden.",
  },
  {
    scope: "rechnungen:versand-melden",
    label: "Versand melden",
    kurz: "Versand melden",
    zeilenLabel: "Rechnungen: Versand melden",
    liest: "rechnungen:lesen",
    hint: "Markiert festgeschriebene Rechnungen als versendet, wenn ein anderes Programm sie verschickt hat, und ersetzt dabei eine bestehende Markierung; sendet und bucht nichts.",
  },
  {
    scope: "einnahmen:buchen",
    label: "Einnahmen ohne Rechnung buchen",
    kurz: "Einnahmen",
    zeilenLabel: "Einnahmen: Buchen",
    hint: "Erfasst Einnahmen ohne eigene Rechnung und ihre Minderungen und bucht sie sofort; ohne Datei entsteht ein Eigenbeleg.",
  },
  {
    scope: "kontakte:notizen",
    label: "Notizen an Kontakten",
    kurz: "Notizen",
    zeilenLabel: "Kontakte: Notizen",
    hint: "Liest, schreibt und löscht die internen Notizen an Kontakten. „Kontakte lesen“ zeigt sie nicht.",
  },
  {
    scope: "kontakte:ablegen",
    label: "Unterlagen an Kontakten ablegen",
    kurz: "Ablegen",
    zeilenLabel: "Kontakte: Unterlagen ablegen",
    hint: "Legt Dateien an einem Kontakt ab, etwa vom iPhone. Liest weder Kontakte noch Unterlagen; die Antwort nennt nur den Namen des Kontakts, bei dem die Datei liegt.",
  },
  {
    scope: "kontakte:unterlagen",
    label: "Unterlagen der Kontakte lesen",
    kurz: "Unterlagen",
    zeilenLabel: "Kontakte: Unterlagen lesen",
    hint: "Listet die Unterlagen der Kontakte auf und lädt sie herunter, etwa Verträge. In OpenBuch sieht sie nur der Inhaber.",
  },
  {
    scope: "kontakte:bankdaten",
    label: "Bankdaten der Kontakte",
    kurz: "Bankdaten",
    zeilenLabel: "Kontakte: Bankdaten",
    liest: "kontakte:lesen",
    hint: "Liest Bankverbindungen und Steuernummer der Kontakte und ändert sie zusammen mit „Kontakte schreiben“. An diese IBAN gehen deine Überweisungen an Lieferanten.",
  },
  {
    scope: "rechnungen:vorlagen-anlegen",
    label: "Serienvorlagen anlegen",
    kurz: "Vorlagen anlegen",
    zeilenLabel: "Serienvorlagen: Anlegen",
    hint: "Legt neue Vorlagen für wiederkehrende Rechnungen an.",
  },
  {
    scope: "rechnungen:vorlagen-bearbeiten",
    label: "Serienvorlagen bearbeiten",
    kurz: "Vorlagen bearbeiten",
    zeilenLabel: "Serienvorlagen: Bearbeiten",
    hint: "Ändert pausierte Vorlagen und löscht Vorlagen ohne erzeugte Rechnungen.",
  },
  {
    scope: "bank:importieren",
    label: "Bankumsätze importieren",
    kurz: "Bank-Import",
    zeilenLabel: "Bankumsätze: Importieren",
    hint: "Liefert Bankumsätze in freigegebene Quellen; liest keine Umsätze und bucht nichts.",
  },
  {
    scope: "kontoauszuege:anlegen",
    label: "Kontoauszüge hochladen",
    kurz: "Kontoauszüge",
    zeilenLabel: "Kontoauszüge: Hochladen",
    hint: "Lädt Kontoauszüge als Entwurf ohne Umsätze hoch und liest keine Umsätze; Festschreiben und Stornieren bleiben in Haben.",
  },
  {
    scope: "lohn:lesen",
    label: "Meldungen zum Lohn lesen",
    kurz: "Lohn",
    zeilenLabel: "Lohn: Meldungen",
    liest: "elster:lesen",
    hint: "Lohnsteuer-Anmeldungen und Lohnsteuerbescheinigungen unter den Übermittlungen an ELSTER und die Namen von Mitarbeitern in Fristen, keine Beträge.",
  },
  {
    scope: "webhooks:verwalten",
    label: "Webhooks verwalten",
    kurz: "Webhooks",
    zeilenLabel: "Webhooks: Verwalten",
    hint: "Legt eigene Webhooks an, liest, testet und löscht sie – nur für Ereignisse zu Daten, die das Token lesen darf.",
  },
  {
    scope: "webhooks:intern",
    label: "Webhooks ins eigene Netz",
    kurz: "Webhooks intern",
    zeilenLabel: "Webhooks: Eigenes Netz",
    hint: "Erlaubt Webhooks an Adressen im eigenen Netz und auf diesem Server, etwa an n8n im selben Docker-Netz. Ohne dieses Recht gehen Webhooks des Tokens nur an öffentliche Adressen.",
  },
  {
    scope: "adressbuch:lesen",
    label: "Adressbuch (CardDAV)",
    kurz: "Adressbuch",
    zeilenLabel: "Adressbuch (CardDAV)",
    hint: "Liest Kontakte und Ansprechpartner mit Telefon, E-Mail, Anschrift, Webseite, Kundennummer und Funktion fürs Handy.",
  },
  // Belege herunterladen (#3872), ändern und buchen (#439): eigene Rechte statt Stufen über „Hochladen“, sonst ersetzte eine höhere Stufe belege:anlegen
  {
    scope: "belege:dateien",
    label: "Belege herunterladen",
    kurz: "Belege herunterladen",
    zeilenLabel: "Belege: Herunterladen",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Liest Belege und lädt ihre Dateien herunter, wie sie hochgeladen wurden, auch von gebuchten und stornierten; ändert nichts.",
  },
  {
    scope: "belege:bearbeiten",
    label: "Belege ändern",
    kurz: "Belege ändern",
    zeilenLabel: "Belege: Ändern",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Ändert ungebuchte Belege (Lieferant, Nummer, Datum, Positionen, Steuer) mit Versionsprüfung; bucht nichts.",
  },
  {
    scope: "belege:buchen",
    label: "Belege buchen",
    kurz: "Belege buchen",
    zeilenLabel: "Belege: Buchen",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Liest die Buchungsvorschau und bucht Belege ohne Klick in Haben, mit denselben Prüfungen; gebuchte Belege sind festgeschrieben, Storno braucht ein eigenes Recht.",
  },
  {
    scope: "belege:stornieren",
    label: "Belege löschen und stornieren",
    kurz: "Belege stornieren",
    zeilenLabel: "Belege: Stornieren",
    liest: "belege:lesen",
    gruppe: "Belege",
    hint: "Löscht ungebuchte Belege samt Datei und storniert gebuchte mit einer Gegenbuchung. Auf Wunsch hebt es dabei auch ihre Zuordnungen im Bankabgleich auf.",
  },
];
