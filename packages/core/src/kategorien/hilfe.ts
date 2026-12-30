import type { ExpenseCategory } from "../kontenplan.ts";

/*
 * Erklärung je Ausgabenkategorie für das Fenster „Alle Kategorien“ und die Liste als PDF und CSV: was dazugehört, zwei
 * Beispiele, was woanders hingehört und welche Umsatzsteuer üblich ist. Nur zur Anzeige; gebucht wird nach dem Beleg.
 */

export interface KategorieHilfe {
  /** Was dazugehört, ein Satz */
  was: string;
  beispiele: readonly [string, string];
  /** Was hier nicht hingehört und wo es stattdessen steht */
  nicht?: string;
  /** Übliche Umsatzsteuer auf der Rechnung */
  ust: string;
}

const NEUNZEHN = "meist 19 %";
const KEINE = "keine";

export const KATEGORIE_HILFE: Record<ExpenseCategory, KategorieHilfe> = {
  software: {
    was: "Programme, Apps und Lizenzen, die du mietest oder befristet nutzt.",
    beispiele: ["Abo für ein Büropaket oder ein Grafikprogramm", "Zugang zu einem Dienst für Videokonferenzen"],
    nicht: "Webspace, Domains und Wartung gehören zu „Hosting und IT-Dienste“.",
    ust: "19 %, bei Anbietern im Ausland oft Steuerschuld bei dir (§ 13b UStG)",
  },
  edv: {
    was: "Hosting, Domains und Dienstleistungen rund um deine IT.",
    beispiele: ["Server oder Webspace", "Wartung und Support durch einen Dienstleister"],
    nicht: "Neue Geräte gehören zu „Hardware“ oder „Anlagegut“.",
    ust: "19 %, bei Anbietern im Ausland oft Steuerschuld bei dir (§ 13b UStG)",
  },
  reparatur: {
    was: "Reparatur und Wartung von Maschinen, Möbeln und Geräten.",
    beispiele: ["Reparatur der Kaffeemaschine im Laden", "Wartung einer Werkzeugmaschine"],
    nicht: "Räume, IT und Fahrzeuge haben eigene Kategorien.",
    ust: NEUNZEHN,
  },
  miete: {
    was: "Miete und Pacht für Büro, Laden, Werkstatt oder Lager.",
    beispiele: ["Monatsmiete für das Büro", "Platz im Coworking"],
    nicht: "Dein Arbeitszimmer zu Hause hat eine eigene Kategorie, Heizung und Strom ebenso.",
    ust: "keine oder 19 %, je nachdem, ob der Vermieter mit Umsatzsteuer vermietet (§ 9 UStG)",
  },
  raumnebenkosten: {
    was: "Betriebskosten, die dein Vermieter neben der Miete abrechnet.",
    beispiele: ["Nebenkostenabrechnung des Vermieters", "Umlage für Müll, Aufzug und Hausmeister"],
    nicht: "Verträge, die du selbst mit Versorgern hast, gehören zu „Strom, Gas und Wasser“ oder „Heizung“.",
    ust: "wie bei der Miete",
  },
  heizung: {
    was: "Heizkosten für deine Geschäftsräume.",
    beispiele: ["Fernwärme", "Heizöl oder Pellets"],
    nicht: "Rechnet der Vermieter die Heizung ab, passt „Nebenkosten der Geschäftsräume“.",
    ust: NEUNZEHN,
  },
  stromGasWasser: {
    was: "Energie und Wasser für deine Geschäftsräume.",
    beispiele: ["Abschlag an den Stromversorger", "Rechnung der Stadtwerke"],
    nicht: "Strom für ein Elektroauto gehört zu „Kfz: Laden, Tanken, Wartung“.",
    ust: "Strom und Gas 19 %, Wasser 7 %, Abwasser oft keine",
  },
  reinigung: {
    was: "Reinigung deiner Geschäftsräume, auch Putzmittel dafür.",
    beispiele: ["Rechnung der Reinigungsfirma", "Fensterputzer für den Laden"],
    nicht: "Der Lohn einer angestellten Reinigungskraft ist Personal.",
    ust: NEUNZEHN,
  },
  raumReparatur: {
    was: "Instandhaltung und Schönheitsreparaturen in deinen Geschäftsräumen.",
    beispiele: ["Maler für das Büro", "Reparatur der Heizung oder der Eingangstür"],
    nicht: "Ein Umbau mit neuem Nutzen ist ein Anlagegut.",
    ust: NEUNZEHN,
  },
  raumSonstige: {
    was: "Übrige Kosten deiner Geschäftsräume.",
    beispiele: ["Pflanzen und Dekoration im Büro", "Bewachung oder Alarmanlage im Abo"],
    nicht: "Miete, Energie, Reinigung und Reparaturen haben eigene Kategorien.",
    ust: NEUNZEHN,
  },
  arbeitszimmer: {
    was: "Der abziehbare Anteil deiner Wohnkosten für das häusliche Arbeitszimmer.",
    beispiele: ["Anteil an der Miete", "Anteil an Strom und Heizung"],
    nicht: "Ohne eigenes Zimmer gilt die Tagespauschale unter „Pauschalen“.",
    ust: "meist keine",
  },
  geraeteMiete: {
    was: "Miete für Geräte, Möbel und Maschinen.",
    beispiele: ["Leihgerät für eine Baustelle", "Miete für Messemöbel"],
    nicht: "Mietwagen gehören zu den Reisekosten oder zu „Kfz: sonstige Kosten“.",
    ust: NEUNZEHN,
  },
  geraeteLeasing: {
    was: "Leasingraten für Geräte und Ausstattung.",
    beispiele: ["Leasing des Kopierers", "Leasing eines Notebooks"],
    nicht: "Fahrzeuge und Dienstfahrräder haben eigene Kategorien.",
    ust: NEUNZEHN,
  },
  hardware: {
    was: "Selbständig nutzbare Geräte bis 800 € netto je Stück, sofort abziehbar (§ 6 Abs. 2 EStG).",
    beispiele: ["Notebook", "Schreibtischstuhl"],
    nicht:
      "Monitor, Tastatur und Drucker arbeiten nur mit einem Computer und sind keine geringwertigen Wirtschaftsgüter (H 6.13 EStH): Buche sie wie teurere Geräte als „Anlagegut“, meist mit einem Jahr Nutzungsdauer.",
    ust: NEUNZEHN,
  },
  telefon: {
    was: "Festnetz und Mobilfunk für den Betrieb.",
    beispiele: ["Rechnung für den Handyvertrag", "Aufladung einer Prepaid-Karte"],
    nicht: "Den privaten Anteil trägst du am Beleg ein. Das Telefon selbst ist Hardware.",
    ust: NEUNZEHN,
  },
  internet: {
    was: "Internetanschluss für den Betrieb.",
    beispiele: ["Glasfaseranschluss im Büro", "Datentarif für einen mobilen Router"],
    nicht: "Webspace und Domains gehören zu „Hosting und IT-Dienste“.",
    ust: NEUNZEHN,
  },
  buero: {
    was: "Verbrauchsmaterial für die Büroarbeit.",
    beispiele: ["Papier, Stifte und Ordner", "Toner und Druckerpatronen"],
    nicht: "Geräte und Möbel gehören zu „Hardware“.",
    ust: NEUNZEHN,
  },
  betriebsbedarf: {
    was: "Verbrauchsmaterial für den Betrieb, das kein Bürobedarf ist und in kein Produkt eingeht.",
    beispiele: ["Schutzhandschuhe und Arbeitskleidung", "Batterien und Klebeband"],
    nicht: "Material für deine Produkte gehört zu „Rohstoffe und Material“, Werkzeug zu „Werkzeuge und Kleingeräte“.",
    ust: NEUNZEHN,
  },
  werkzeuge: {
    was: "Werkzeug und kleine Geräte mit geringem Wert.",
    beispiele: ["Schraubendreher und Bohrer", "Akku für die Bohrmaschine"],
    nicht: "Über 250 € netto je Stück nimmst du „Hardware“ (bis 800 €) oder „Anlagegut“, weil es dafür ein Verzeichnis braucht (§ 6 Abs. 2 EStG).",
    ust: NEUNZEHN,
  },
  entsorgung: {
    was: "Abholung von Müll, Bauschutt oder Altgeräten.",
    beispiele: ["Container für Bauschutt", "Rechnung des Wertstoffhofs"],
    nicht: "Müllgebühren in der Nebenkostenabrechnung gehören zu „Nebenkosten der Geschäftsräume“.",
    ust: "19 %, städtische Gebühren oft keine",
  },
  literatur: {
    was: "Bücher und Zeitschriften für deinen Beruf, gedruckt oder digital.",
    beispiele: ["Fachbuch", "Abo einer Fachzeitschrift"],
    nicht: "Tageszeitungen und Romane sind meist privat.",
    ust: "meist 7 %",
  },
  fortbildung: {
    was: "Kurse und Veranstaltungen, die dein Wissen im Beruf erweitern.",
    beispiele: ["Seminar oder Onlinekurs", "Eintritt zu einer Fachkonferenz"],
    nicht: "Fahrt und Hotel gehören zu den Reisekosten.",
    ust: "19 % oder keine, wenn der Kurs nach § 4 Nr. 21 UStG befreit ist",
  },
  fahrtkosten: {
    was: "Fahrten zu Kunden und Terminen ohne eigenes Fahrzeug.",
    beispiele: ["Bahnticket", "Taxi zum Kunden"],
    nicht: "Tanken gehört zu „Kfz“, Kilometer mit dem Privatwagen zu „Pauschalen“, Reisen deiner Mitarbeiter zu „Reisekosten: Mitarbeiter“.",
    ust: "Bahn und Nahverkehr 7 %, Taxi meist 7 %, Mietwagen 19 %, Flug ins Ausland keine",
  },
  uebernachtung: {
    was: "Unterkunft auf deinen eigenen Geschäftsreisen.",
    beispiele: ["Hotelzimmer", "Pension auf der Messe"],
    nicht: "Dein Frühstück gehört zu „Reisekosten: Eigene Verpflegung“; Parken und Maut gehören zu „Reisekosten: Nebenkosten“.",
    ust: "Übernachtung und Speisen 7 %, Getränke und Parkplatz 19 %",
  },
  reisenebenkosten: {
    was: "Kleine Kosten, die auf deinen Geschäftsreisen nebenbei anfallen.",
    beispiele: ["Parkgebühr am Bahnhof", "Fähre, Gepäck oder Schließfach"],
    nicht: "Tickets gehören zu „Reisekosten: Fahrten“, Hotels zu „Reisekosten: Übernachtung“.",
    ust: "19 %, öffentliche Parkscheinautomaten keine",
  },
  eigeneVerpflegung: {
    was: "Dein eigenes Essen auf Geschäftsreisen; statt der Kosten zählt die Verpflegungspauschale.",
    beispiele: ["Frühstück auf der Hotelrechnung", "Abendessen allein im Hotel"],
    nicht: "Die Pauschale trägst du unter Pauschalen oder Reisekosten ein. Essen mit Kunden gehört zu „Bewirtung von Geschäftspartnern“.",
    ust: "Speisen 7 %, Getränke 19 %; die Vorsteuer ist abziehbar",
  },
  reiseMitarbeiter: {
    was: "Fahrt, Unterkunft und Verpflegung deiner Mitarbeiter auf Dienstreisen.",
    beispiele: ["Hotel für einen Mitarbeiter", "Bahnticket zum Montageort"],
    nicht: "Deine eigenen Reisen haben eigene Kategorien. Mit dem Lohn ausgezahlte Spesen stehen in der Lohnbuchung.",
    ust: "wie auf der Rechnung; ausgezahlte Pauschalen ohne Umsatzsteuer",
  },
  porto: {
    was: "Briefe und Pakete der Verwaltung.",
    beispiele: ["Briefmarken", "Einschreiben an ein Amt"],
    nicht: "Der Versand von Ware an Kunden gehört zu „Ausgangsfrachten“.",
    ust: "Briefmarken und Briefe der Post keine (§ 4 Nr. 11b UStG), Pakete oft 19 %",
  },
  verpackung: {
    was: "Material, in dem du Ware verschickst oder abgibst.",
    beispiele: ["Versandkartons", "Polstermaterial und Etiketten"],
    ust: NEUNZEHN,
  },
  ausgangsfrachten: {
    was: "Versand deiner Ware an Kunden.",
    beispiele: ["Paketdienst für Bestellungen", "Spedition zum Kunden"],
    nicht: "Fracht beim Einkauf gehört zu „Bezugsnebenkosten“, Briefe zu „Porto“.",
    ust: NEUNZEHN,
  },
  werbung: {
    was: "Alles, womit du für deinen Betrieb wirbst.",
    beispiele: ["Anzeigen im Internet", "Visitenkarten und Flyer"],
    nicht: "Geschenke an Geschäftspartner haben eigene Kategorien.",
    ust: "19 %, bei Anbietern im Ausland oft Steuerschuld bei dir (§ 13b UStG)",
  },
  provisionen: {
    was: "Provisionen für vermittelte Aufträge und Verkäufe.",
    beispiele: ["Verkaufsgebühr eines Marktplatzes", "Provision für einen Handelsvertreter"],
    nicht: "Gebühren für Zahlungen gehören zu „Kontoführung und Gebühren“, Arbeit von Subunternehmern zu „Fremdleistungen“.",
    ust: "19 %, bei Marktplätzen im Ausland oft Steuerschuld bei dir (§ 13b UStG)",
  },
  bewirtung: {
    was: "Essen mit Geschäftspartnern aus geschäftlichem Anlass; 70 % mindern den Gewinn (§ 4 Abs. 5 Satz 1 Nr. 2 EStG).",
    beispiele: ["Geschäftsessen mit einem Kunden", "Essen nach einer Verhandlung"],
    nicht: "Essen nur mit deinen Mitarbeitern gehört zu „Bewirtung und Aufmerksamkeiten für Mitarbeiter“.",
    ust: "Speisen 7 % (seit 2026), Getränke 19 %",
  },
  aufmerksamkeiten: {
    was: "Getränke und Snacks im Betrieb, Arbeitsessen nur mit Mitarbeitern und kleine Gesten; voll abziehbar.",
    beispiele: ["Kaffee, Wasser und Kekse für das Büro", "Pizza bei einem langen Arbeitseinsatz"],
    nicht: "Mit Geschäftspartnern am Tisch ist es Bewirtung. Über 60 € je Anlass wird es für den Mitarbeiter Arbeitslohn (R 19.6 LStR).",
    ust: "Lebensmittel 7 %, Getränke meist 19 %",
  },
  geschenke: {
    was: "Geschenke an Geschäftspartner bis 50 € netto je Person und Jahr.",
    beispiele: ["Wein für einen Kunden", "Buch zum Projektabschluss"],
    nicht: "Teurere Geschenke sind nicht abziehbar und haben eine eigene Kategorie. Schreib den Empfänger auf den Beleg.",
    ust: "19 % oder 7 %, je nach Ware",
  },
  geschenkeNichtAbziehbar: {
    was: "Geschenke an Geschäftspartner über 50 € je Person und Jahr; sie mindern den Gewinn nicht.",
    beispiele: ["Hochwertiger Präsentkorb", "Eintrittskarten für einen Kunden"],
    ust: "ohne Vorsteuerabzug (§ 15 Abs. 1a UStG)",
  },
  beratung: {
    was: "Anwalt, Notar und andere Beratung.",
    beispiele: ["Prüfung eines Vertrags", "Unternehmensberatung"],
    nicht: "Die Steuerberatung gehört zu „Buchführung und Steuerberatung“.",
    ust: NEUNZEHN,
  },
  buchfuehrung: {
    was: "Steuerberatung, laufende Buchführung und Abschluss.",
    beispiele: ["Rechnung der Steuerberaterin", "Lohnabrechnung durch ein Lohnbüro"],
    nicht: "Die Löhne selbst gehören zu „Personal“. Deine private Steuererklärung ist keine Betriebsausgabe.",
    ust: NEUNZEHN,
  },
  wareneinkauf: {
    was: "Ware, die du unverändert weiterverkaufst.",
    beispiele: ["Ware vom Großhändler", "Artikel für den Onlineshop"],
    nicht: "Was du verarbeitest, gehört zu „Rohstoffe und Material“.",
    ust: "19 % oder 7 %, je nach Ware",
  },
  rohstoffe: {
    was: "Material, das du verarbeitest oder für Aufträge verbrauchst.",
    beispiele: ["Holz und Schrauben für die Werkstatt", "Mehl und Zucker für die Backstube"],
    nicht: "Unverändert weiterverkaufte Ware gehört zu „Wareneinkauf“, Putz- und Hilfsmittel des Betriebs zu „Sonstiger Betriebsbedarf“.",
    ust: "19 %, Lebensmittel meist 7 %",
  },
  bezugsnebenkosten: {
    was: "Fracht und Versand beim Einkauf deiner Ware.",
    beispiele: ["Lieferkosten des Großhändlers", "Spedition für eine Palette Ware"],
    nicht: "Der Versand an deine Kunden gehört zu „Ausgangsfrachten“.",
    ust: NEUNZEHN,
  },
  zoelle: {
    was: "Zoll auf Ware aus Ländern außerhalb der EU.",
    beispiele: ["Zollbescheid", "Vom Paketdienst ausgelegter Zoll"],
    nicht: "Die Einfuhrumsatzsteuer aus demselben Bescheid hat eine eigene Kategorie.",
    ust: KEINE,
  },
  fremdleistung: {
    was: "Arbeit anderer Unternehmen, die in deine Aufträge eingeht.",
    beispiele: ["Freie Mitarbeiterin in einem Kundenprojekt", "Subunternehmer auf der Baustelle"],
    nicht: "Beratung für deinen eigenen Betrieb gehört zu „Rechts- und Beratungskosten“.",
    ust: "19 %, bei Bauleistungen und Firmen im Ausland oft Steuerschuld bei dir (§ 13b UStG)",
  },
  geldverkehr: {
    was: "Gebühren für Konto, Karte und Zahlungen.",
    beispiele: ["Kontoführung der Bank", "Gebühren eines Zahlungsdienstes"],
    nicht: "Zinsen für einen Kredit buchst du unter „Darlehen“.",
    ust: "meist keine (§ 4 Nr. 8 UStG)",
  },
  kfzBetrieb: {
    was: "Laufende Kosten eines Fahrzeugs im Betriebsvermögen.",
    beispiele: ["Benzin oder Ladestrom", "Ölwechsel und Wäsche"],
    nicht: "Für den Privatwagen gilt die Kilometerpauschale unter „Pauschalen“.",
    ust: "19 %",
  },
  kfzVersicherung: {
    was: "Haftpflicht und Kasko für Fahrzeuge des Betriebs.",
    beispiele: ["Jahresbeitrag der Haftpflicht", "Schutzbrief"],
    ust: "keine, die Versicherungsteuer ist keine Vorsteuer",
  },
  kfzSteuer: {
    was: "Kraftfahrzeugsteuer für Fahrzeuge des Betriebs.",
    beispiele: ["Bescheid des Hauptzollamts", "Steuer für den Anhänger"],
    ust: KEINE,
  },
  kfzReparatur: {
    was: "Reparaturen an Fahrzeugen des Betriebs.",
    beispiele: ["Rechnung der Werkstatt", "Neue Bremsen"],
    nicht: "Inspektion und Ölwechsel passen auch zu „Kfz: Laden, Tanken, Wartung“.",
    ust: "19 %",
  },
  kfzLeasing: {
    was: "Leasingraten für Autos und Transporter.",
    beispiele: ["Monatliche Leasingrate", "Sonderzahlung zu Beginn"],
    nicht: "Elektroautos, begünstigte Plug-in-Hybride und Fahrräder haben eigene Kategorien, weil bei der Gewerbesteuer weniger hinzugerechnet wird.",
    ust: "19 %",
  },
  elektroLeasing: {
    was: "Leasingraten für Elektroautos und für Plug-in-Hybride bis 50 g CO2 je Kilometer oder ab 80 km elektrischer Reichweite (Verträge vor 2025: ab 60 km).",
    beispiele: ["Leasing eines Elektroautos", "Plug-in-Hybrid mit 90 km elektrischer Reichweite"],
    nicht: "Verbrenner und andere Hybride gehören zu „Kfz: Leasing“, Fahrräder zu „Leasing Fahrrad und E-Bike“.",
    ust: "19 %",
  },
  fahrradLeasing: {
    was: "Leasingraten für Fahrräder und E-Bikes, die keine Kraftfahrzeuge sind.",
    beispiele: ["Dienstrad für einen Mitarbeiter", "Lastenrad mit Motor bis 25 km/h"],
    nicht: "S-Pedelecs bis 45 km/h sind Kraftfahrzeuge und gehören zu „Kfz: Leasing Elektroauto“.",
    ust: "19 %",
  },
  kfzSonstige: {
    was: "Was bei Fahrzeugen des Betriebs sonst noch anfällt.",
    beispiele: ["Garage oder Stellplatz", "Hauptuntersuchung und Maut"],
    ust: "19 %, Gebühren von Behörden keine",
  },
  versicherung: {
    was: "Versicherungen für den Betrieb.",
    beispiele: ["Berufshaftpflicht", "Inhaltsversicherung für das Büro"],
    nicht: "Deine Kranken-, Renten- und Lebensversicherung ist privat.",
    ust: "keine, die Versicherungsteuer ist keine Vorsteuer",
  },
  beitraege: {
    was: "Pflichtbeiträge und Mitgliedschaften für den Betrieb.",
    beispiele: ["Beitrag zur IHK oder Handwerkskammer", "Berufsverband"],
    nicht: "Beiträge für Arbeitnehmer an die Berufsgenossenschaft haben eine eigene Kategorie.",
    ust: "meist keine",
  },
  loehneDirekt: {
    was: "Löhne und Abgaben, die ein Lohnbüro berechnet hat, wenn du keine Lohnbuchung anlegst.",
    beispiele: ["Überweisung des Nettolohns", "Beiträge an die Krankenkasse"],
    nicht: "Mit einer Lohnbuchung unter „Lohn“ ordnest du die Zahlung dieser zu, sonst zählt sie doppelt.",
    ust: KEINE,
  },
  berufsgenossenschaft: {
    was: "Gesetzliche Unfallversicherung für deine Mitarbeiter.",
    beispiele: ["Beitragsbescheid der Berufsgenossenschaft", "Vorschuss auf den Jahresbeitrag"],
    nicht: "Deine eigene freiwillige Versicherung gehört zu „Beiträge“.",
    ust: KEINE,
  },
  versorgungskassen: {
    was: "Betriebliche Altersversorgung für deine Mitarbeiter.",
    beispiele: ["Beitrag an die Pensionskasse", "Direktversicherung für eine Mitarbeiterin"],
    nicht: "Deine eigene Vorsorge ist privat.",
    ust: KEINE,
  },
  personalFreiwillig: {
    was: "Freiwillige Leistungen an deine Mitarbeiter neben dem Lohn.",
    beispiele: ["Gutschein bis 50 € im Monat (§ 8 Abs. 2 Satz 11 EStG)", "Weihnachtsfeier"],
    nicht:
      "Getränke im Büro gehören zu „Bewirtung und Aufmerksamkeiten für Mitarbeiter“. Die 50 € sind eine Freigrenze: Ist es mehr, gehört der ganze Betrag in die Lohnabrechnung.",
    ust: "wie auf der Rechnung; bei Sachgeschenken an Mitarbeiter meist ohne Vorsteuerabzug",
  },
  sonstiges: {
    was: "Betriebsausgaben, für die es keine passende Kategorie gibt.",
    beispiele: ["Einmalige Kosten ohne eigene Kategorie", "Gebühr für eine Genehmigung"],
    nicht: "Such zuerst nach einem Stichwort: Viel in dieser Kategorie führt zu Rückfragen.",
    ust: "wie auf der Rechnung",
  },
  anlage: {
    was: "Gegenstände über 800 € netto, die du länger als ein Jahr nutzt; sie werden abgeschrieben.",
    beispiele: ["Firmenwagen", "Maschine oder Möbel"],
    nicht: "Bis 800 € netto passt „Hardware“.",
    ust: NEUNZEHN,
  },
  einfuhrumsatzsteuer: {
    was: "Umsatzsteuer, die der Zoll bei der Einfuhr erhebt; sie ist Vorsteuer und kein Aufwand.",
    beispiele: ["Bescheid des Zolls", "Vom Paketdienst ausgelegte Einfuhrumsatzsteuer"],
    nicht: "Der Zoll selbst gehört zu „Zölle und Einfuhrabgaben“.",
    ust: "der ganze Betrag ist die Steuer",
  },
  geleisteteAnzahlung: {
    was: "Rechnung über eine Anzahlung vor der Leistung; Aufwand wird sie erst mit der Schlussrechnung.",
    beispiele: ["Anzahlung für einen Messestand", "Abschlag vor Beginn der Arbeiten"],
    nicht: "Nur bei GmbH und UG. Im Einzelunternehmen zählt die Zahlung sofort, also die Kategorie der Leistung wählen.",
    ust: "wie auf der Rechnung, abziehbar mit der Zahlung",
  },
  privatentnahme: {
    was: "Der private Teil eines Belegs; er mindert den Gewinn nicht.",
    beispiele: ["Privater Einkauf auf derselben Rechnung", "Eigene Altersvorsorge"],
    ust: "ohne Vorsteuerabzug",
  },
};
