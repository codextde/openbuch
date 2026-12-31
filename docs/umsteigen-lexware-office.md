---
title: "Umsteigen von Lexware Office auf OpenBuch"
description: >-
  Schritt für Schritt von Lexware Office zu OpenBuch: was sich dort exportieren lässt, wie jeder Teil hier ankommt
  und was du neu einrichtest.
---

# Umsteigen von Lexware Office

Diese Seite führt durch den ganzen Wechsel: was du in Lexware Office (früher Lexoffice) sicherst, wie es in OpenBuch ankommt und was du neu anlegst. Die Einzelheiten je Weg stehen unter [Umzug aus Lexoffice / Lexware Office](lexoffice.md).

Was sich dort exportieren lässt, stammt aus den [öffentlichen Hilfeseiten](https://help.lexware.de/de-form/articles/548298-weitere-exporte-listen-belege-und-konten-aus-lexware-office-exportieren) des Anbieters und der Beschreibung seiner [Public API](https://developers.lexware.io/), Stand Dezember 2026. Er kann beides ändern.

> [!WARNING]
> Die Übernahme ist nach dieser öffentlichen Beschreibung gebaut und mit nachgestellten Daten getestet. An einem echten Konto lief sie noch nicht. Rechne beim ersten Mal mit Fehlern und kündige erst, wenn der [Abgleich](#7-vergleichen) für jedes Jahr aufgeht.

## Was wie ankommt

| Was | So bekommst du es dort heraus | So kommt es in OpenBuch an |
| --- | --- | --- |
| Kunden und Lieferanten | Public API, Skript oder CSV-Export der Kontakte | als [Kontakte](lexoffice.md#drei-wege), per CSV über den [CSV-Import](csv-import-kontakte.md) |
| Produkte und Services | Public API, Skript oder je ein CSV-Export | als [Artikel](artikel.md), per CSV über den [CSV-Import](csv-import-artikel.md) |
| Rechnungen und Belege mit PDF und E-Rechnung | Public API oder Skript | im [Archiv der alten Jahre](umzug-exporte.md#unveränderlich-archiviert), mit Suche, getrennt von deiner neuen Buchhaltung |
| Dieselben ohne API und Skript | Export aller Belege als ZIP | als Datei im Archiv, ohne Suche nach einzelnen Belegen |
| Offene Rechnungen und offene Belege | mit den Belegen aus API oder Skript | als Rechnung oder Beleg zum [Stichtag](umzug-offene-posten.md#stichtag), damit du die Zahlung zuordnen kannst |
| Buchungen | DATEV-Buchungsstapel je Jahr | [zeilenweise lesbar](umzug-exporte.md#datev-buchungsstapel) im Archiv; bei GmbH und UG Vorschlag für die [Eröffnung](umzug-gmbh.md#eröffnung-aus-dem-datev-stapel-gmbh-und-ug) |
| Daten für die Betriebsprüfung | eigener Export je Zeitraum | als Datei im Archiv |
| Anlagen | Anlagenspiegel im Export für die Betriebsprüfung, nur für ein ganzes Jahr | mit dem Restbuchwert [von Hand oder als CSV](anlagen-uebernehmen.md) |
| Protokolle der Voranmeldungen | einzeln als PDF | als Datei im Archiv, zum Vergleichen |
| Bankumsätze | nicht | [Bank neu verbinden](bank-verbinden.md); die Auszüge der alten Jahre gibt dir deine Bank |
| Lohn | nicht | [Umstieg beim Lohn](lohn-umstieg.md): Mitarbeiter per CSV, Werte seit Jahresbeginn von Hand |
| Angebote, Auftragsbestätigungen und Lieferscheine | Public API oder Skript | als [Auftragsdokumente im Archiv](lexoffice.md#angebote-auftragsbestätigungen-und-lieferscheine); laufende legst du neu an |
| Mahnungen, wiederkehrende Rechnungen | PDF je Dokument | nicht übernommen; laufende legst du neu an |
| Logo, Layout, Texte, Zugänge | nicht | [neu einrichten](#8-den-rest-einrichten) |

## Schritt für Schritt

### 1. Zeitpunkt festlegen

Am einfachsten ist der **1. Januar**: Das alte Jahr schließt du noch im alten Programm ab, das neue beginnt in OpenBuch. Unter dem Jahr geht es auch, dann führst du für EÜR und Umsatzsteuer beide Teile zusammen, siehe [Umzug planen](umzug-planen.md).

Sprich den Termin mit deiner Steuerberatung ab. Sie sagt dir auch, welche Unterlagen sie in welcher Form braucht.

### 2. OpenBuch einrichten

1. [Installieren](schnellstart.md) und das [erste Konto](einrichtung-konto.md) anlegen.
2. [Firmendaten](einrichtung-firmendaten.md), [Rechtsform](einrichtung-rechtsform.md), Kontenrahmen und Ist- oder Soll-Versteuerung [wie bisher](einrichtung-versteuerung.md) eintragen. Die Versteuerung entscheidet, wie offene Posten gebucht werden.
3. Bank, E-Mail und ELSTER noch nicht verbinden, das kommt in Schritt 8.

### 3. In Lexware Office sichern

Diese Dateien brauchst du in jedem Fall, gleich welchen Weg du in Schritt 4 nimmst. Du findest sie in den Einstellungen unter **Export**, jeweils für ein ganzes Geschäftsjahr:

- [ ] **DATEV-Buchungsstapel** je Jahr, die Fassung ohne Belegbilder reicht. Fehlen Berater- und Mandantennummer, trägst du dort Platzhalter ein.
- [ ] **Export für die Betriebsprüfung** je Jahr (Z3, auch IDEA genannt), mit Anlagenspiegel und Protokoll. Er schreibt die Buchungen des Zeitraums dort fest: Mach ihn erst, wenn das Jahr fertig gebucht ist.
- [ ] **Alle Belege** je Jahr als ZIP. Das ist deine Sicherung, falls der Abruf in Schritt 4 nicht klappt.
- [ ] **Protokolle** der übermittelten Voranmeldungen.
- [ ] Rechnest du dort Lohn ab: Lohnkonten, Lohnjournale und Bescheinigungen aller Mitarbeiter, siehe [Umstieg beim Lohn](lohn-umstieg.md#im-bisherigen-programm).
- [ ] Gehen in Schritt 4 weder API noch Skript: Angebote, Aufträge und Lieferscheine, die du noch brauchst, als PDF.

Speicher die Dateien außerhalb des Browsers, etwa in einem Ordner je Jahr. OpenBuch legt sie in Schritt 6 unverändert ab.

### 4. Kontakte, Artikel und Belege holen

Öffne in OpenBuch **Einstellungen › Import**, wähle „Lexware Office“ und **Import starten**. Es gibt drei Wege:

| Dein Tarif | Weg |
| --- | --- |
| XL | [Public API](lexoffice-api.md): API-Schlüssel eintragen und **Alles abrufen** |
| S, M oder L | [Skript](lexoffice-sicherung.md#sicherung-aus-der-web-oberfläche), das in deinem angemeldeten Browser läuft und ZIP-Dateien herunterlädt |
| Beides klappt nicht | [Nur die Exporte](lexoffice-sicherung.md#nur-über-die-exporte): Kontakte und Artikel per CSV, die Belege als ZIP |

Für den dritten Weg exportierst du Kontakte, Produkte und Services dort jeweils auf ihrer eigenen Seite als CSV. OpenBuch erkennt die Spalten, siehe [Kontakte](csv-import-kontakte.md) und [Artikel](csv-import-artikel.md). Benutzt du [eigene Einheiten](rechnungen-artikel.md#eigene-einheiten), fragt die Vorschau, ob sie angelegt werden sollen.

### 5. Offene Posten übernehmen

Rechnungen und Belege, die am Stichtag noch nicht bezahlt waren, übernimmst du [einzeln oder alle auf einmal](umzug-offene-posten.md). Lies vorher, [wie sie gebucht werden](umzug-buchung.md): Übernommenes lässt sich nicht zurücknehmen.

Ohne API und Skript gibt es keine Liste. Dann erfasst du offene Rechnungen und Belege von Hand.

### 6. Exporte ablegen

Leg die Dateien aus Schritt 3 im Import unter [Exporte ablegen](umzug-exporte.md) ab, jede mit ihrem Jahr. Danach sind sie Teil deines [Jahresarchivs](exporte-jahresarchiv.md) und lassen sich nicht mehr ändern oder löschen.

### 7. Vergleichen

Der [Abgleich je Jahr](umzug-abgleich.md) stellt Einnahmen, Ausgaben und Umsatzsteuer der übernommenen Belege zusammen und nennt, was fehlt. Leg die Zahlen aus Lexware Office und die Protokolle der Voranmeldungen daneben. Was bei den Steuerarten auffällt, erklärt [Abgleich bei Lexware Office](lexoffice-abgleich.md).

### 8. Den Rest einrichten

- [ ] **[Rechnungsnummer](umzug-abgleich.md#rechnungsnummern-weiterzählen)** weiterzählen lassen, damit keine doppelt vergeben wird.
- [ ] **[Bank verbinden](bank-verbinden.md)**, Beginn am ersten Tag nach dem Stichtag. Frühere Umsätze sind im alten Programm gebucht.
- [ ] **[Anlagen](anlagen-uebernehmen.md)** mit dem Restbuchwert zum Stichtag eintragen.
- [ ] **[Kautionen und Darlehen](sonstige-posten.md)**, die noch offen sind, mit dem Stand zum Stichtag eintragen.
- [ ] **[Logo und Layout](beleggestaltung.md)**, [Textbausteine](rechnungen-texte.md#textbausteine) und [Zahlungsbedingungen](zahlungsbedingungen.md) anlegen.
- [ ] **[E-Mail-Versand](einrichtung-email.md)** und bei Bedarf die [Adresse für Belege](belege-email.md) einrichten.
- [ ] **[ELSTER](einrichtung-elster.md)**: Zertifikat hinterlegen oder über Mein ELSTER abgeben. Die Dauerfristverlängerung gilt beim Finanzamt weiter, in OpenBuch [trägst du sie ein](umsatzsteuer-dauerfrist.md).
- [ ] **[Wiederkehrende Rechnungen](rechnungen-wiederkehrend.md)** und [Dauerbelege](belege-dauerbelege.md) neu anlegen und dort beenden, sonst gehen zwei Rechnungen hinaus.
- [ ] **[Lastschriftmandate](kontakte-bankdaten.md)** mit Referenz und Datum am Kontakt eintragen.
- [ ] **[Mitarbeiter und Steuerberatung](rechte.md)** einladen.
- [ ] **[Backup](installation-backup.md)** prüfen: Ab jetzt liegen deine Bücher nur bei dir.

### 9. Kündigen

Kündige erst nach der gemeinsamen [Checkliste](umzug.md#vor-der-kündigung). Nimm den API-Schlüssel danach aus OpenBuch heraus und widerrufe ihn in Lexware Office.

Laut [Hilfeseite des Anbieters](https://help.lexware.de/de-form/articles/548281-bleiben-meine-daten-nach-der-kundigung-erhalten) kannst du dich nach der Kündigung zehn Jahre lang anmelden, lesen und exportieren; kostenlos ist das „bis auf Weiteres“. Verlass dich nicht allein darauf, und lösch das Konto dort nicht, bevor dein Archiv vollständig ist: Danach sind die Daten weg.

## Was hier anders ist

- **OpenBuch läuft bei dir.** Updates und Backups machst du selbst, siehe [Schnellstart](schnellstart.md#im-alltag). Wer keinen Server hat, liest [Ohne eigenen Server](gehostet.md).
- **Gebucht ist gebucht.** Festgeschriebene Rechnungen und gebuchte Belege änderst du nicht mehr, du [stornierst](rechnungen-korrigieren.md) und erfasst neu.
- **Lohnmeldungen** an die Krankenkassen gibst du im [SV-Meldeportal](lohn-sv.md) ab.
- **Ein Geschäftskonto** gibt es nicht. Führst du deins über Lexware Office, klär vor der Kündigung, was mit dem Konto geschieht.

Was OpenBuch insgesamt kann und was nicht, steht unter [Funktionen](funktionen.md).

*Lexware Office und Lexoffice sind Marken ihrer Inhaber. OpenBuch steht mit dem Anbieter in keiner Verbindung.*
