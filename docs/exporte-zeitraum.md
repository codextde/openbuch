---
title: "Exporte für einen Zeitraum"
description: >-
  DATEV, Bankumsätze, Listen, Konten und Prüfungsdaten für Monat, Quartal, Jahr oder freie Tage auf einer
  Seite herunterladen.
---

# Exporte für einen Zeitraum

Die Seite **Exporte** (Link unter **Einstellungen › Export**, **Auswertungen** und auf der Seite der Steuerberatung) hat einen Zeitraum für alle Downloads: Monat, Quartal, Jahr oder **Von–bis** mit höchstens drei Kalenderjahren. Ohne Auswahl ist es der vergangene Monat. Auch die Steuerberatung lädt hier alles herunter.

- **DATEV:** der Buchungsstapel für Monat, Quartal oder Jahr. Belegbilder, Steuerschlüssel und Nachbuchungen gibt es unter [Einstellungen › Export](exporte-datev-belegbilder.md).
- **Bankumsätze (ZIP):** je Konto mit Umsätzen eine CSV-Datei, auch von stillgelegten Konten und Zahlungsdienstleistern, nie von privaten. **Nur nicht zugeordnete** lässt weg, was schon ganz einem Beleg, einer Rechnung oder einer Kategorie zugeordnet ist; die Spalte **Nicht zugeordnet** nennt den offenen Rest. Für Konten mit deutscher oder österreichischer IBAN liegt im Ordner `DATEV` dieselbe Auswahl im Format [ASCII-Weiterverarbeitungsdatei](https://wissensplattform.apps.datev.de/help/document/9226961) (Dok.-Nr. 9226961) für das elektronische Bankbuchen. Entweder bucht die Kanzlei daraus oder sie liest den Buchungsstapel ein: Beides zusammen bucht die Umsätze doppelt.
- **Rechnungen und Belege:** je eine Liste als CSV mit Beträgen, Bezahltem, letzter Zahlung und offenem Rest, oder beides mit allen Dateien als ZIP. Eine Grenze wie bei der [ZIP über der Liste](rechnungen-liste.md#liste-als-zip) gibt es nicht. **Zeitraum nach** Belegdatum oder Tag der Zahlung; bei der Zahlung genügt ein Teilbetrag. Bar oder privat bezahlte Belege zählen am Tag ihrer Zahlung, Skonto und Verrechnungen sind keine Zahlung.
- **Konten:** die Saldenliste, alle Kontenblätter der Sachkonten in einer Datei oder die Forderungen und Verbindlichkeiten je Kunde und Lieferant. Saldenliste und Kontenblätter gehen nur innerhalb eines Wirtschaftsjahres. Der Anfangssaldo eines Kunden zählt alle früheren Buchungen; übernommene Eröffnungssalden ohne Kontakt stehen unter „Ohne Kontakt“.
- **Betriebsprüfung (ZIP):** nur die Daten aus dem Zeitraum der Prüfung, siehe unten.
- **Jahresarchiv:** das [ganze Kalenderjahr](exporte-jahresarchiv.md), in dem der Zeitraum endet.

## Daten für die Betriebsprüfung

Die Finanzverwaltung darf bei einer Außenprüfung die Daten auf einem Datenträger verlangen (Datenüberlassung, § 147 Abs. 6 AO), aber nur für die Jahre und Steuerarten der Prüfungsanordnung. Das Jahresarchiv enthält mehr, etwa alle Bankumsätze und das Änderungsprotokoll. Dieser Export enthält:

| Datei | Inhalt |
| --- | --- |
| `buchungen/journal.csv` | alle Buchungen mit Konto, Betrag, Steuerschlüssel und Herkunft |
| `buchungen/salden.csv` | Eröffnung, Soll, Haben und Saldo je Konto, wenn der Zeitraum in einem Wirtschaftsjahr liegt |
| `stammdaten/kontenplan.csv` | die bebuchten Konten |
| `stammdaten/debitoren.csv`, `kreditoren.csv` | Kunden und Lieferanten mit Buchungen im Zeitraum |
| `rechnungen/rechnungen.csv`, `positionen.csv` | festgeschriebene Rechnungen und ihre Positionen |
| `belege/belege.csv`, `positionen.csv` | die Eingangsbelege und ihre Positionen |
| `kasse/kassenbuch.csv` | das Kassenbuch, wenn du eines führst |

Wählbar sind die Originaldateien der Rechnungen und Belege, das Anlagenverzeichnis (nur für ein ganzes Jahr) und das Änderungsprotokoll, dazu in `benutzer.csv` die Personen und Zugänge, die darin stehen. `index.xml` und DTD liegen wie im Jahresarchiv bei, dazu Prüfsummen. **Sieh die Daten vor der Übergabe durch**: Texte von Belegen und Buchungen können Angaben enthalten, die nicht zur Prüfung gehören.
