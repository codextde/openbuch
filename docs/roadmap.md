---
title: "Roadmap: was als Nächstes kommt"
description: >-
  Wo die Planung von Haben steht, was bewusst nicht kommt, was ohne Zertifizierung nicht geht und
  was blockiert ist.
---

# Roadmap

Was als Nächstes kommt, steht im **[Project „Roadmap Haben“ auf GitHub](https://github.com/orgs/Speicherstadt/projects/3)**.
Jede Karte ist ein Issue oder ein Entwurf, mit Aufwand, Bereich und Hinweis:

| Spalte | Bedeutung |
| --- | --- |
| Später | Kommt nach den geplanten Karten |
| Geplant | Wird gebaut, von oben nach unten |
| In Arbeit | Jemand baut daran |
| Im nächsten Release | Umgesetzt und gemergt, kommt mit der nächsten Version |
| Erledigt | Veröffentlicht; das Issue ist geschlossen. Fehlt danach etwas, gern ein neues Issue mit Verweis auf das alte |

Die Reihenfolge: zuerst Fehler bei Steuer und Buchung, dann kleine Wünsche aus dem Alltag, dann was
Freiberuflern und kleinen GmbHs beim Buchen am meisten fehlt.

Wünsche kommen als
[Issue](https://github.com/codextde/openbuch/issues/new/choose); beim Einordnen bekommt jedes Issue einen kurzen
Kommentar, ob und wo es ins Board kommt, oder eine Rückfrage; was umgesetzt ist, steht im jeweiligen
Kapitel der Doku und in den [Releases](https://github.com/codextde/openbuch/releases).

## Offen beim Lohn

Beim [Dienstwagen](lohn-dienstwagen.md) als Sachbezug ([#2293](https://github.com/Speicherstadt/haben/issues/2293)) fehlen Elektro- und Hybridfahrzeuge, Nutzungsentgelt, die Pauschalierung der Fahrten und das Fahrtenbuch. Offen ist außerdem der Programmablaufplan 2027 für die Lohnsteuer ([#2327](https://github.com/Speicherstadt/haben/issues/2327)). Von den Werten für 2027 sind einige noch [vorläufig](lohn-jahreswerte.md#vorläufige-werte-2027).

## Recht ab 2028

Schon verkündet, aber erst ab 2028 wirksam. OpenBuch baut es vor dem genannten Tag:

| Ab | Was | Quelle |
| --- | --- | --- |
| 1.1.2028 | E-Rechnung im Inland auch für Betriebe bis 800.000 € Vorjahresumsatz; eigene Rechnungen sind schon heute ZUGFeRD oder XRechnung | § 27 Abs. 38 UStG |
| 1.1.2028 | Körperschaftsteuer 14 %, danach jedes Jahr ein Punkt weniger bis 10 % ab 2032; Verlustabzug über dem Sockel wieder 60 % | § 23 Abs. 1 KStG, § 10d Abs. 2 EStG |
| 1.1.2028 | Pflicht zur elektronischen Kasse über 100.000 € Gesamtumsatz und ab 12.000 € Barumsatz | § 146b AO, BGBl. 2026 I Nr. 412 |
| 2028 | Anlagenverzeichnis mit der E-Bilanz, für Wirtschaftsjahre nach dem 31.12.2027 | § 60 EStDV, BGBl. 2025 I Nr. 372 |
| 1.1.2028 | Zuschlag für mitversicherte Ehegatten: 2,5 Punkte Krankenversicherung, 0,52 Punkte Pflegeversicherung | § 242b SGB V, BGBl. 2026 I Nr. 228; § 55c SGB XI, Nr. 438 |
| 1.1.2028 | Minijob: Pflegebeitrag des Arbeitgebers in Höhe des Beitragssatzes; Faktor F mit Pflegeversicherung | § 59b SGB XI, § 20 Abs. 2a SGB IV, BGBl. 2026 I Nr. 438 |
| 1.1.2028 | Teilarbeitsunfähigkeit mit teilweisem Krankengeld, Abruf und Zustimmung elektronisch ab 1.7.2028 | § 44c SGB V, § 109 SGB IV, BGBl. 2026 I Nr. 228 |
| 1.1.2028 | Insolvenzgeldumlage 0,15 %; [Kurzarbeitergeld](lohn-kurzarbeit.md) nur noch elektronisch beantragen | § 360 SGB III, BGBl. 2026 I Nr. 411 |
| 1.1.2028 | Lohnsteuerabzug: Beiträge zur Altersvorsorge und Merkmale der privaten Kranken- und Pflegeversicherung | § 10 Abs. 2c, § 39 Abs. 4a, § 39a EStG, BGBl. 2026 I Nr. 408 |
| 1.1.2029 | Freistellungsbescheinigung beim Bauabzug elektronisch beantragen; geänderte Lohnsteuerbescheinigung | § 48b, § 41b EStG, BGBl. 2026 I Nr. 408 |
| 1.1.2029 | Kassenexport nach DSFinV-K 3.0, freiwillig ab 2028 | BZSt, DSFinV-K 3.0.1 |
| 1.7.2029 | Ende der Regel für Konsignationslager; Erklärung zur Organschaft ab 2030 möglich | § 6b, § 2c, § 27 UStG, BGBl. 2026 I Nr. 408 |
| 1.1.2030 | Umsatzsteuerliche Organschaft nur noch nach Erklärung gegenüber dem Finanzamt | § 2c UStG, BGBl. 2026 I Nr. 408 |
| 1.1.2030 | Neue Vorsorgepauschale beim Lohnsteuerabzug | § 39b EStG, BGBl. 2026 I Nr. 408 |

## Bewusst nicht

| Thema | Grund |
| --- | --- |
| Lagerbestand und Bestellungen an Lieferanten | Kein Kern einer Buchhaltung; gehört in eine Warenwirtschaft. Haben setzt bei der Rechnung des Lieferanten an ([#1528](https://github.com/Speicherstadt/haben/issues/1528)) |
| Private Einkommensteuererklärung | Arbeitslohn, Vorsorge, Kinder und Belege der vorausgefüllten Steuererklärung gehören zum Haushalt, nicht in die Buchhaltung des Betriebs; den Gewinn liefert Haben [für die Einkommensteuer](jahreserklaerung-einkommensteuer.md#für-die-einkommensteuer) ([#2739](https://github.com/Speicherstadt/haben/issues/2739)) |
| Eigener Suchdienst (Elasticsearch, Meilisearch, Typesense o. Ä.) | Die Schnellsuche bleibt in PostgreSQL: keine Kopie der Finanzdaten außerhalb der Datenbank, Rechte und Backup an einer Stelle. Mit den Mengen aus #617 bleibt sie unter 100 ms (p95). Neu bewertet wird erst, wenn sie das trotz Index und Abfrage nicht mehr schafft oder unscharfe Suche gewünscht wird ([Entscheidung](adr/suche-postgres.md), [#1051](https://github.com/Speicherstadt/haben/issues/1051)) |
| Stoppuhr, Projektverwaltung mit Budget und Laufzeit je Projekt oder Kunde, Teamplanung und Kalenderabgleich in beide Richtungen | Gehören in eigene Werkzeuge; den Rahmen eines Auftrags bildet die [Auftragsbestätigung](auftragsbestaetigungen.md#rechnungen-zur-auftragsbestätigung) ab (neue Rechnungen übernehmen je Position den offenen Rest, bei Überschreitung ein Hinweis, [#3537](https://github.com/Speicherstadt/haben/issues/3537)); abrechenbare Leistungen erfasst Haben selbst oder übernimmt sie über die API („Abrechenbare Leistungen“, [#417](https://github.com/Speicherstadt/haben/issues/417), [#2640](https://github.com/Speicherstadt/haben/issues/2640)) |
| Bestellungen und Versand verwalten | Rechnungen, Erstattungen und Zahlungen aus [WooCommerce, Shopify, Shopware und ePages](webshops.md) übernimmt OpenBuch; für andere Shops gibt es API und n8n. Bestellungen mit Status, Druck-Buttons, Sendungsnummern und Webhook-Aktionen würden Haben zum Versandtool machen; eigene Seiten bekommen bewusst keine Anmeldung von Haben, weil eine fremde Seite mit der Sitzung festschreiben oder an ELSTER senden könnte ([#199](https://github.com/Speicherstadt/haben/issues/199)) |
| Lastschrifteinzug über einen Zahlungsdienst | Eingezogen wird über die eigene Bank mit der [Sammeldatei](rechnungen-lastschrift.md). Wer dafür GoCardless nutzt, legt die Zahlungen dort an; [Umsätze und Auszahlungen](bank-mollie-sumup-gocardless.md) ruft OpenBuch ab |
| Flickergrafik für chipTAN optisch | Die Animation bräuchte eine Abstimmung je Bildschirm und Lesegerät; chipTAN manuell, photoTAN und die Freigabe in der App gehen |
| Updates aus der Oberfläche | Die App bräuchte Rechte auf dem Server (etwa den Docker-Socket); wer sie übernimmt, hätte den ganzen Server. Updates laufen über den Weg der Installation ([Updates](installation-updates.md), [#1115](https://github.com/Speicherstadt/haben/issues/1115), [#2167](https://github.com/Speicherstadt/haben/issues/2167)) |
| Native Apps und Widgets | OpenBuch ist eine installierbare Web-App mit [Scanner](belege-scannen.md), [Mitteilungen](benachrichtigungen.md) und [App-Sperre](handy.md); zwei App-Stores zu pflegen lohnt nicht |
| Vertriebstrichter und Mitarbeiterportal | Kein Kern einer Buchhaltung für kleine Betriebe. Ihre Abrechnungen laden Mitarbeiter unter [Meine Unterlagen](meine-unterlagen.md) selbst herunter; [Aufgaben](aufgaben.md), [Verlauf am Kontakt](kontakte-verlauf.md) und [Benachrichtigungen](benachrichtigungen.md) gibt es |
| Vereine und gemeinnützige Körperschaften | [Sphären](buchhaltung-sphaeren.md) gibt es für die steuerbegünstigte GmbH und UG. Vereine brauchen dazu Zuwendungsbestätigungen, Anlage Gem und einen Vereinskontenrahmen wie SKR42 oder SKR49. Das planen wir nicht selbst; ausgeschlossen ist es nicht, wenn jemand mit Erfahrung in Vereinsbuchhaltung es umsetzen und dauerhaft betreuen will, nach einem gemeinsamen Entwurf ([#412](https://github.com/Speicherstadt/haben/issues/412), [#497](https://github.com/Speicherstadt/haben/issues/497)) |
| Mehrere Geschäftsidentitäten mit eigenen Steuerdaten | Ein Unternehmer hat ein Unternehmen (§ 2 Abs. 1 Satz 2 UStG), auf der Rechnung steht sein vollständiger Name; Marken mit Logo, Kontakt und Zahlungskonto gibt es als [Markenprofile](beleggestaltung-marken.md#markenprofile) ([#245](https://github.com/Speicherstadt/haben/issues/245)) |
| E-Mails als HTML mit Editor | Hoher Aufwand (Editor, Vorschau, sicheres HTML, Darstellung in vielen Mailprogrammen) bei wenig Nutzen. Textvorlagen je Art und Sprache mit Platzhaltern gibt es ([#115](https://github.com/Speicherstadt/haben/issues/115)), dazu eine feste [Signatur](einrichtung-email.md#signatur), auf Wunsch mit Logo ([#4021](https://github.com/Speicherstadt/haben/issues/4021)) |
| Vorlagen mit HTML-Renderer | Ein Renderer wie WeasyPrint brächte Python in den Container und ein Risiko für PDF/A; auch kein eigener Renderer-Container und kein zweiter Dienst, der die PDFs von Typst nachbearbeitet (etwa Gotenberg für Briefpapier), denn zwei Wege zu PDF/A und ZUGFeRD wären doppelt zu prüfen und zu pflegen. Nachbearbeiten mit pdf-lib, wie beim Anhängen von `factur-x.xml` in `@speicherstadt/einvoice`, bleibt der eine Weg. Die Gestaltung läuft über die Typst-Vorlage, auch mit [eigenen Layouts](belegvorlagen.md) ([#113](https://github.com/Speicherstadt/haben/issues/113), [#1590](https://github.com/Speicherstadt/haben/issues/1590)) |
| Eigenes lernendes Modell für Vorschläge | Vorschläge lernen ohne Modell aus allen früheren Zuordnungen ([Bank](bank-vorschlaege-ohne-rechnung.md), [Belege](belege-ki.md#vorschläge-aus-früheren-belegen), [#295](https://github.com/Speicherstadt/haben/issues/295)); ein Modell kostet Pflege ohne deutlichen Gewinn ([#107](https://github.com/Speicherstadt/haben/issues/107)) |
| Zins- und Tilgungspläne berechnen | Den Plan liefert die Bank, die Rate lässt sich aufgeteilt buchen; Zinsmethoden, Sondertilgungen und Schlussraten je Vertrag nachzurechnen kostet viel Pflege für wenig Gewinn. Zinsen für [verliehenes Geld und Gesellschafterdarlehen](sonstige-posten.md#darlehen) rechnet OpenBuch taggenau aus. Vertrag und Tilgungsplan der Bank legst du als [Unterlagen am Darlehen](bank-darlehen.md#unterlagen) ab ([#326](https://github.com/Speicherstadt/haben/issues/326)) |
| ELSTER über die API | Was ans Finanzamt geht, bleibt ein Klick in OpenBuch. Stornieren und korrigieren kann die API mit [eigenem Recht](api-stornieren.md) |
| Frei vergebene Rechnungsnummer je Entwurf | Nummern vergibt Haben beim Festschreiben aus dem Nummernkreis; eine Nummer von Hand müsste Eindeutigkeit und Zähler selbst absichern ([#328](https://github.com/Speicherstadt/haben/issues/328)) |
| Bankumsatz frei auf jedes Konto mit Steuerschlüssel buchen | Voranmeldung, EÜR und E-Bilanz hängen an den Kategorien; im Bankabgleich wird [direkt auf eine Kategorie gebucht](bank-kategorie.md), auch auf ein [eigenes Konto](buchhaltung-eigene-konten.md) mit geerbter Zuordnung. Was ohne Bankumsatz gebucht werden muss, etwa eine Sachentnahme, geht als [freie Buchung mit Steuerschlüssel](buchhaltung-manuell.md) ([#324](https://github.com/Speicherstadt/haben/issues/324), [#502](https://github.com/Speicherstadt/haben/issues/502)) |
| Eigene Konten mit mehr als vier Stellen | Der DATEV-Export nutzt Sachkonten mit vier Stellen, fünfstellige Nummern sind dort Personenkonten; für getrennte Auswertungen reichen [eigene Konten](buchhaltung-eigene-konten.md) mit vier Stellen und [Kostenstellen](buchhaltung-kostenstellen.md) ([#3593](https://github.com/Speicherstadt/haben/issues/3593)) |
| Personenkonten im Journal | Offene Posten führt Haben je Rechnung und Beleg; Personenkonten braucht die Steuerberatung im DATEV-Export, dort setzt Haben sie ein ([Personenkonten](exporte-personenkonten.md#personenkonten)) ([#327](https://github.com/Speicherstadt/haben/issues/327)). Aus einem [Belegimport](belegimport.md#zahlungen-journal-und-eür) übernommene zählen wie die Sammelkonten ([#2777](https://github.com/Speicherstadt/haben/issues/2777)) |
| Texterkennung (OCR) vor dem Modell | Für Scans und Fotos liest ein Vision-Modell besser als OCR mit Textmodell, deshalb bekommt es weiter das Bild. Für Suche und Vorschau erkennt OpenBuch Text wahlweise in einem [eigenen Container](belege-texterkennung.md) ([#128](https://github.com/Speicherstadt/haben/issues/128), [#329](https://github.com/Speicherstadt/haben/issues/329)) |
| Getrennte Verzeichnisse für Kunden und Lieferanten | Eine Firma ist oft beides und stünde sonst doppelt drin; ein Kontakt hat die Rollen Kunde und Lieferant ([#224](https://github.com/Speicherstadt/haben/issues/224)) |
| Angaben zu den Abzugsvoraussetzungen des Arbeitszimmers (Mittelpunkt, Mitbenutzung, Grundriss) | Erklärungen des Steuerpflichtigen, keine Buchung; die Jahresaufstellung ermittelt nur die Aufwendungen ([#3526](https://github.com/Speicherstadt/haben/issues/3526)) |
| Zweite Farbe auf Rechnungen | Text und Beträge in der Akzentfarbe lesen sich schlecht; die Grautöne leiten sich aus der Akzentfarbe ab ([#222](https://github.com/Speicherstadt/haben/issues/222)) |
| Bankkonto vor dem Anlegen benennen, IBAN auf Rechnungen aus dem Zweck | Benennen vor dem Anlegen würde den Ablauf mit Enable Banking unterbrechen, und der Zweck eines Kontos setzt nicht die IBAN auf Rechnungen ([#105](https://github.com/Speicherstadt/haben/issues/105)). |
| Fremdwährungsrechnung mit deutscher Umsatzsteuer bei Ist-Versteuerung | Gesperrt statt nachgebildet: Sonst änderte sich die Steuer einer festgeschriebenen Rechnung mit dem Kurs bei der Zahlung ([#109](https://github.com/Speicherstadt/haben/issues/109)) |
| Eigene Anbindung einzelner Dokumentenarchive (etwa Paperless-ngx oder Belegt), Beleg nur als Link | Haben bleibt lose gekoppelt und offen für jedes Archiv: Alle schicken Belege über dieselbe [API](api-belege.md#belege), keines bekommt Sonderlogik in Haben; festgeschriebene Rechnungen und auf Wunsch Eingangsdokumente gibt Haben ebenso allgemein an eine Adresse weiter ([Dokumentenarchiv](dokumentenarchiv.md)). Das Original gehört nach Haben (§ 147 AO); ein Link auf ein fremdes Archiv sichert weder Unveränderbarkeit noch Aufbewahrung ([#631](https://github.com/Speicherstadt/haben/issues/631)) |
| Andere Datenbank oder Aufteilung in Dienste | Unveränderbarkeit nach GoBD hängt an Triggern in PostgreSQL; ohne sie hinge sie nur an Berechtigungen und App-Code ([#63](https://github.com/Speicherstadt/haben/issues/63)) |
| Eigener `dev`-Branch | Trunk-based auf `main`, Release Candidates als Tags mit `:next` ([#92](https://github.com/Speicherstadt/haben/issues/92)) |
| Paket `packages/contracts` | Server-Funktionen mit Zod und die Schnittstellen der Module (`index.ts`) decken die Verträge ab ([#81](https://github.com/Speicherstadt/haben/issues/81)) |

## Nicht machbar ohne Zertifizierung oder Lizenz

Die ganze Liste mit dem besten Weg stattdessen steht unter [Was OpenBuch nicht selbst kann](was-openbuch-nicht-kann.md).

| Thema | Warum nicht | Was Haben stattdessen tut |
| --- | --- | --- |
| Meldungen an die Sozialversicherung, Beitragsnachweise, Erstattungsanträge | Nur aus systemgeprüften Programmen (§ 95b SGB IV, Prüfung durch die ITSG) | [Ausfüllliste](lohn-sv.md#sv-meldeportal) zum Eintragen im SV-Meldeportal der ITSG |
| Datenübermittlung zur Betriebsprüfung der Rentenversicherung (euBP) | Nur aus systemgeprüften Programmen (§ 28p Abs. 6a SGB IV mit § 95b SGB IV) | [Unterlagen für die Prüfung](lohn-pruefung.md#betriebsprüfung-der-rentenversicherung) als Tabellen für ein Lohnbüro oder den Prüfdienst; die Buchungen über den DATEV-Export |
| Eigenes Geschäftskonto | Banklizenz | Abruf bestehender Konten über Enable Banking, FinTS oder Vivid, [Senden über FinTS](ueberweisungen-senden.md) |
| Überweisungen senden für andere | Zahlungsauslösedienst, braucht eine Erlaubnis der BaFin (§ 10 ZAG) | Senden nur für das eigene Unternehmen auf dem eigenen Server, sonst die [SEPA-Datei](ueberweisungen.md) |
| DATEV-Online-Schnittstellen | Kostenpflichtige Partnerschaft mit DATEV | [Belege von selbst per E-Mail](kanzlei-belegversand.md) an die Upload-Adresse der Kanzlei, dazu Buchungsstapel und [Belegbilder](exporte-datev-belegbilder.md) als Dateien |
| Hinterlegung des Jahresabschlusses als XML oder XBRL | Schema und XBRL-Vorgaben des Bundesanzeiger Verlags gibt es nur nach einer Freischaltung, ihre Nutzungsbedingungen untersagen die Weitergabe; die Testplattform nur auf Anfrage ([Hinterlegung](gmbh-abschluss-hinterlegung.md#xml-oder-xbrl-statt-pdf)) | Bilanz als PDF, das das Register gegen ein Entgelt je Zeichen umwandelt, oder Abtippen im Webformular |
| Kassensystem mit TSE | Elektronische Kassen brauchen eine zertifizierte technische Sicherheitseinrichtung (§ 146a AO) | Kein Kassensystem für den Ladenverkauf; das Kassenbuch führt Bargeld ([Kasse](kasse.md)) und liest die Tagesabschlüsse deiner [Registrierkasse](kasse-registrierkasse.md) aus DSFinV-K oder CSV |
| Rechnungen über Peppol | Zugelassener Zugangspunkt mit Vertrag und Zertifikat | XRechnung herunterladen oder per E-Mail senden, auch [an Behörden](rechnungen-versenden.md#an-behörden) |
| Zahlungen zurückrufen, zurückgeben oder bestätigen | Das kann nur die kontoführende Bank | [Fertiges Schreiben mit Frist und eigener Zahlungsnachweis](bank-klaeren.md) aus dem Umsatz |

## Blockiert

| Thema | Was fehlt |
| --- | --- |
| Bescheide automatisch prüfen | Die Liste der Bescheidwertnummern, um festgesetzte Steuer und neue Vorauszahlungen aus den Bescheiddaten (ESB) zu lesen und mit der Erklärung zu vergleichen. Das Satzformat steht im ERiC-Entwicklerhandbuch (Kap. 15.4), die Liste (`Bescheidnr_*.zip`) laut Handbuch (Kap. 9.1) im ELSTER-Entwicklerbereich, nicht im Dokumentationspaket. |
| Lohnsteuerbescheinigung ab 2026 über ERiC | Die Schnittstelle der LSTMitteilung (Verfahren ElsterKMV), die ab 2026 die Datenart LStB ablöst; sie steht nur auf esteuer.de, nicht im ERiC-Paket. Bis dahin übermittelst du im ELSTER-Portal und vermerkst die Übermittlung ([Lohn](lohn-bescheinigung.md#lohnsteuerbescheinigung)) |

Schemas und Feldlisten der Datenarten, die ERiC kennt, stehen in der **Jahresdokumentation** der Finanzverwaltung. Sie liegt ohne Anmeldung neben den ERiC-Paketen auf download.elster.de, als `ERiC-<Version>-Dokumentation.zip` im Ordner der Hauptversion (für 44.3.6.0: [`eric_44/ERiC-44.3.6.0-Dokumentation.zip`](https://download.elster.de/download/eric/eric_44/ERiC-44.3.6.0-Dokumentation.zip)).

## Quellen

Bei der Suche nach Feldkennungen und Abläufen geprüft:

| Quelle | Lizenz | Was drin ist |
| --- | --- | --- |
| [viking](https://github.com/capocasa/viking) | MIT | UStVA, USt-Erklärung, EÜR, ESt mit Anlagen, Sonstige Nachricht, Bankverbindung, Postfach mit Otto; Vorbild für Haben |
| [erica](https://github.com/digitalservicebund/erica) (DigitalService, Steuerlotse) | MIT | Belegabruf (VaSt) und vereinfachte Einkommensteuererklärung |
| [EasyCash&Tax](https://github.com/Thomas-Mielke-Software/EasyCash) | GPL-3.0 | Feldkennungen der Anlage EÜR und AVEÜR |
| [finamt](https://github.com/spaceoctahedron/finamt) | AGPL-3.0 | Umsatzsteuererklärung |
| [elster-form-helper-api](https://github.com/dennismenken/elster-form-helper-api) | MIT | Zeilen und Texte der Vordrucke für USt, GewSt und KSt 2020–2025, aber keine Feldkennungen |
| [sturm](https://github.com/C-0711/sturm.0711.io) | ohne Lizenzangabe | Feldliste der Jahresdokumentation 2024 (Kontext, Kennung, Format) für alle Anlagen der Einkommensteuer |
| [lohnsteuer-bmf](https://pypi.org/project/lohnsteuer-bmf/) | MIT | Lohnsteuer und Parameter 2024–2026 nach BMF-Programmablaufplan; Querprobe für die Tests der Lohnsteuer |
