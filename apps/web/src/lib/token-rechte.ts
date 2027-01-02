/* Was ein API-Token darf: alle Rechte mit Beschreibung, was sie einschließen und welche an eine Quelle gebunden sind */

/**
 * Rechte eines Tokens. haben:lesen und die übrigen mit haben: gelten für die Werkzeuge über MCP, adressbuch:lesen für das Adressbuch per CardDAV, die
 * übrigen für die REST-API. Gebucht wird über ein Token nur mit eigenen Rechten: rechnungen:festschreiben schreibt
 * Entwürfe der einen externen Quelle fest, die beim Anlegen in Haben gewählt wird, samt Buchung, und versendet sie
 * (#1918), bereits bezahlte und mit dem Schalter finalizeUnpaid auch unbezahlte; lieferscheine:festschreiben vergibt für
 * Lieferscheine zur Rechnung derselben Quelle Nummer und PDF, ohne Buchung (#3646); belege:buchen bucht Belege ohne Klick mit
 * denselben Prüfungen wie in der Oberfläche (#439). rechnungen:mahnen mahnt überfällige Rechnungen derselben Quelle und
 * bucht nichts (#3562). Stornieren und korrigieren hat eigene Rechte, was an ELSTER geht, bleibt ein Klick in Haben.
 */
export const TOKEN_SCOPES = [
  "haben:lesen",
  "haben:entwuerfe",
  "haben:bankabruf",
  "haben:kontakte",
  "haben:artikel",
  "haben:auftraege",
  "haben:belege",
  "haben:lohn",
  "stammdaten:lesen",
  "stammdaten:schreiben",
  "kontakte:lesen",
  "kontakte:schreiben",
  "kontakte:notizen",
  "kontakte:ablegen",
  "kontakte:unterlagen",
  "kontakte:bankdaten",
  "mandate:lesen",
  "mandate:schreiben",
  "rechnungen:lesen",
  "rechnungen:entwuerfe",
  "rechnungen:festschreiben",
  "rechnungen:mahnen",
  "rechnungen:stornieren",
  "rechnungen:extern",
  "rechnungen:versand-melden",
  "rechnungen:vorlagen-anlegen",
  "rechnungen:vorlagen-bearbeiten",
  "angebote:lesen",
  "angebote:entwuerfe",
  "angebote:festschreiben",
  "auftragsbestaetigungen:lesen",
  "auftragsbestaetigungen:anlegen",
  "lieferscheine:lesen",
  "lieferscheine:entwuerfe",
  "lieferscheine:festschreiben",
  "belege:lesen",
  "belege:anlegen",
  "belege:dateien",
  "belege:bearbeiten",
  "belege:buchen",
  "belege:stornieren",
  "einnahmen:buchen",
  "anlagen:lesen",
  "ist-kosten:lesen",
  "artikel:lesen",
  "artikel:schreiben",
  "leistungen:lesen",
  "leistungen:schreiben",
  "bank:lesen",
  "bank:importieren",
  "kontoauszuege:anlegen",
  "uebersicht:lesen",
  "elster:lesen",
  "lohn:lesen",
  "webhooks:verwalten",
  "webhooks:intern",
  "adressbuch:lesen",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** Beschreibung je Recht für Einstellungen und OpenAPI */
export const TOKEN_SCOPE_LABELS: Record<TokenScope, string> = {
  "haben:lesen": "KI-Assistent (MCP): Buchhaltung lesen",
  "haben:entwuerfe":
    "KI-Assistent (MCP): Buchhaltung lesen, Entwürfe für Rechnungen und Angebote anlegen und die selbst angelegten ändern; Festschreiben, Versenden und Löschen bleiben in Haben",
  "haben:bankabruf": "KI-Assistent (MCP): Buchhaltung lesen und den Abruf der Bankumsätze starten; TAN, Zuordnen und Buchen bleiben in Haben",
  "haben:kontakte":
    "KI-Assistent (MCP): Buchhaltung lesen, Kontakte anlegen und Name, Anschrift, E-Mail, Telefon und USt-IdNr. ändern; Bankverbindung, Steuer und Zahlungsziel bleiben in OpenBuch",
  "haben:artikel": "KI-Assistent (MCP): Buchhaltung lesen, Katalogartikel anlegen und ändern",
  "haben:auftraege":
    "KI-Assistent (MCP): Buchhaltung und Auftragsbestätigungen lesen, Auftragsbestätigungen vorbereiten, Entwürfe für Lieferscheine anlegen und die selbst angelegten ändern; Festschreiben bleibt in OpenBuch",
  "haben:belege": "KI-Assistent (MCP): Buchhaltung lesen, ungebuchte Belege ergänzen und Links zum Hochladen von Belegen erstellen; Buchen bleibt in OpenBuch",
  "haben:lohn":
    "KI-Assistent (MCP): Buchhaltung lesen samt Lohn: Mitarbeiter mit Namen und Stand ihrer Abrechnung, Meldungen zur Sozialversicherung; keine Beträge je Person",
  "stammdaten:lesen": "API: Firma, Bereiche und Markenprofile lesen, ohne Bankdaten und Steuernummer",
  "stammdaten:schreiben": "API: Stammdaten lesen und eigene Einheiten anlegen",
  "kontakte:lesen": "API: Kontakte und Ansprechpartner lesen, ohne Bankverbindung und Steuernummer",
  "kontakte:schreiben": "API: Kontakte und Ansprechpartner lesen, anlegen, ändern und archivieren, ohne Bankverbindung und Steuernummer",
  "kontakte:notizen": "API: Interne Notizen an Kontakten lesen, anlegen, ändern und löschen",
  "kontakte:ablegen": "API: Dateien an Kontakten ablegen, ohne Kontakte oder Unterlagen zu sehen",
  "kontakte:unterlagen": "API: Unterlagen der Kontakte auflisten und herunterladen",
  "kontakte:bankdaten":
    "API: Bankverbindungen und Steuernummer der Kontakte lesen und mit kontakte:schreiben auch ändern; an diese IBAN gehen deine Überweisungen an Lieferanten",
  "mandate:lesen": "API: SEPA-Lastschriftmandate der Kunden mit Kontoinhaber und IBAN lesen",
  "mandate:schreiben": "API: SEPA-Lastschriftmandate lesen, anlegen und widerrufen",
  "rechnungen:lesen": "API: Rechnungen, Entwürfe und Vorlagen für wiederkehrende Rechnungen lesen",
  "rechnungen:entwuerfe": "API: Rechnungen lesen, Entwürfe anlegen, ändern und löschen",
  "rechnungen:festschreiben":
    "API: Entwürfe einer externen Quelle festschreiben und auf Wunsch per E-Mail versenden; Abschlags- und Schlussrechnung, Storno und Korrektur bleiben in Haben",
  "rechnungen:mahnen": "API: Überfällige Rechnungen einer externen Quelle mahnen und die Mahnung auf Wunsch per E-Mail versenden; bucht nichts",
  "rechnungen:stornieren":
    "API: Festgeschriebene Rechnungen einer externen Quelle stornieren und Korrekturen dazu anlegen oder gleich festschreiben, mit der Quelle * auch Korrekturen ohne Rechnung; bucht die Gegenbuchung",
  "rechnungen:extern":
    "API: Ausgangsrechnungen und Stornos aus einem Fremdsystem einliefern und melden, wann sie versendet wurden, alle Einträge zum Übernehmen mit Stand und den Nummernkreis der Rechnungen lesen; übernommen und gebucht wird in Haben",
  "rechnungen:versand-melden": "API: Rechnungen lesen und festgeschriebene als versendet markieren; sendet und bucht nichts",
  "rechnungen:vorlagen-anlegen": "API: Vorlagen für wiederkehrende Rechnungen anlegen",
  "rechnungen:vorlagen-bearbeiten": "API: Pausierte Vorlagen ändern und Vorlagen ohne erzeugte Rechnungen löschen",
  "angebote:lesen": "API: Angebote und Entwürfe lesen",
  "angebote:entwuerfe": "API: Angebote lesen, Entwürfe anlegen, ändern und löschen",
  "angebote:festschreiben": "API: Angebote lesen, Entwürfe festschreiben und die Antwort des Kunden eintragen",
  "auftragsbestaetigungen:lesen": "API: Auftragsbestätigungen und ihre PDFs lesen",
  "auftragsbestaetigungen:anlegen": "API: Auftragsbestätigungen festschreiben und lesen",
  "lieferscheine:lesen": "API: Lieferscheine und Entwürfe lesen",
  "lieferscheine:entwuerfe": "API: Lieferscheine lesen, Entwürfe anlegen, ändern und löschen",
  "lieferscheine:festschreiben": "API: Lieferschein-Entwürfe einer externen Quelle festschreiben (Nummer und PDF); bucht nichts",
  "belege:lesen": "API: Belege lesen",
  "belege:anlegen": "API: Belege lesen und hochladen (landen als „Zu prüfen“)",
  "belege:dateien": "API: Belege lesen und ihre Dateien herunterladen, wie sie hochgeladen wurden",
  "belege:bearbeiten": "API: Belege lesen und ungebuchte Belege ändern (Lieferant, Datum, Positionen, Steuer); bucht nichts",
  "belege:buchen":
    "API: Belege lesen, die Buchungsvorschau mit Konten lesen und Belege ohne Klick in Haben buchen, mit denselben Prüfungen; Storno bleibt in Haben",
  "belege:stornieren":
    "API: Belege lesen, ungebuchte löschen und gebuchte mit einer Gegenbuchung stornieren; hebt auf Wunsch auch ihre Zuordnungen im Bankabgleich auf",
  "einnahmen:buchen": "API: Einnahmen ohne eigene Rechnung und ihre Minderungen erfassen; bucht sofort",
  "anlagen:lesen": "API: Anlagenverzeichnis lesen: Anlagen mit AfA, Restbuchwert und Beleg",
  "ist-kosten:lesen": "API: Gebuchte Ist-Kosten mit Kostenstellen lesen",
  "artikel:lesen": "API: Katalogartikel lesen",
  "artikel:schreiben": "API: Katalogartikel lesen, anlegen und ändern",
  "leistungen:lesen": "API: Leistungseinträge lesen",
  "leistungen:schreiben": "API: Leistungseinträge lesen, anlegen und löschen (Zeiterfassung)",
  "bank:lesen": "API: Bankumsätze aller Konten, auch privater, mit Gegenpartei, Verwendungszweck und Zuordnungen lesen; ordnet nichts zu und bucht nichts",
  "bank:importieren": "API: Bankumsätze in freigegebene Quellen liefern; liest keine Umsätze und bucht nichts",
  "kontoauszuege:anlegen":
    "API: Kontoauszüge als Datei hochladen (landen als Entwurf ohne Umsätze); liest keine Umsätze; Ändern, Löschen, Festschreiben und Stornieren bleiben in Haben",
  "uebersicht:lesen":
    "API: Stand auf einen Blick und offene Posten lesen: Summen, Fristen und einzelne offene Rechnungen und Belege mit Kunde oder Lieferant; keine einzelnen Bankumsätze",
  "elster:lesen": "API: Übermittlungen an ELSTER mit Art, Zeitraum und Transferticket lesen, ohne Beträge und Namen und ohne die zum Lohn; sendet nichts",
  "lohn:lesen":
    "API: Lohnsteuer-Anmeldungen und Lohnsteuerbescheinigungen unter den Übermittlungen an ELSTER und Namen von Mitarbeitern in Fristen lesen; keine Beträge",
  "webhooks:verwalten": "API: Eigene Webhooks anlegen, lesen, testen und löschen, nur für Ereignisse zu Daten, die das Token lesen darf",
  "webhooks:intern": "API: Webhooks auch an Adressen im eigenen Netz und auf diesem Server anlegen, etwa an n8n im selben Docker-Netz",
  "adressbuch:lesen": "Adressbuch (CardDAV): Kontakte und Ansprechpartner mit Telefon, E-Mail, Anschrift, Webseite, Kundennummer und Funktion lesen",
};

/** Ein Recht schließt ein anderes mit ein: wer schreiben darf, darf auch lesen */
const IMPLIED: Partial<Record<TokenScope, TokenScope>> = {
  "haben:entwuerfe": "haben:lesen",
  "haben:bankabruf": "haben:lesen",
  "haben:kontakte": "haben:lesen",
  "haben:artikel": "haben:lesen",
  "haben:auftraege": "haben:lesen",
  "haben:belege": "haben:lesen",
  "haben:lohn": "haben:lesen",
  "stammdaten:schreiben": "stammdaten:lesen",
  "kontakte:schreiben": "kontakte:lesen",
  "kontakte:bankdaten": "kontakte:lesen",
  "mandate:schreiben": "mandate:lesen",
  "rechnungen:entwuerfe": "rechnungen:lesen",
  "rechnungen:festschreiben": "rechnungen:lesen",
  "rechnungen:mahnen": "rechnungen:lesen",
  "rechnungen:versand-melden": "rechnungen:lesen",
  "rechnungen:stornieren": "rechnungen:lesen",
  "angebote:entwuerfe": "angebote:lesen",
  "angebote:festschreiben": "angebote:lesen",
  "auftragsbestaetigungen:anlegen": "auftragsbestaetigungen:lesen",
  "lieferscheine:entwuerfe": "lieferscheine:lesen",
  "lieferscheine:festschreiben": "lieferscheine:lesen",
  "belege:anlegen": "belege:lesen",
  "belege:dateien": "belege:lesen",
  "belege:bearbeiten": "belege:lesen",
  "belege:buchen": "belege:lesen",
  "belege:stornieren": "belege:lesen",
  "artikel:schreiben": "artikel:lesen",
  "leistungen:schreiben": "leistungen:lesen",
  "lohn:lesen": "elster:lesen",
};

/**
 * Rechte, die nur für die eine Quelle (externalSource) gelten, die beim Anlegen gewählt wird; keins schließt ein anderes
 * ein. Gespeichert ist die Quelle in mcp_tokens.finalize_source, benannt nach dem ersten dieser Rechte.
 */
export const QUELLEN_RECHTE = [
  "rechnungen:festschreiben",
  "rechnungen:mahnen",
  "rechnungen:stornieren",
  "lieferscheine:festschreiben",
] as const satisfies readonly TokenScope[];

export const brauchtQuelle = (scopes: readonly TokenScope[]) => scopes.some((scope) => (QUELLEN_RECHTE as readonly TokenScope[]).includes(scope));

export function hasScope(granted: readonly TokenScope[], needed: TokenScope): boolean {
  return granted.some((scope) => scope === needed || IMPLIED[scope] === needed);
}

/** Alle Rechte, mit denen ein Token lesen darf, was `recht` liest */
export const schluesselMit = (recht: string): TokenScope[] => TOKEN_SCOPES.filter((scope) => scope === recht || IMPLIED[scope] === recht);
