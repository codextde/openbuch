---
title: "Aufbewahren, prüfen und Betriebsprüfung"
description: >-
  Wie lange du Unterlagen aufbewahrst, wie du Prüfsummen und Änderungsprotokoll prüfst und was die
  Betriebsprüfung mit dem Archiv anfängt.
---

# Aufbewahrung

Der Text in `LIESMICH.txt` fasst die Fristen nach § 147 AO und den GoBD so zusammen:

- Bücher und Aufzeichnungen: 10 Jahre
- Buchungsbelege: 8 Jahre (seit 2025)
- Handels- und Geschäftsbriefe: 6 Jahre

Die Frist beginnt mit dem Ende des Kalenderjahrs. Am einfachsten bewahrst du das ganze Archiv 10 Jahre auf, für 2025 also bis mindestens 31.12.2035, unverändert und lesbar, zum Beispiel zusätzlich zum Backup auf einem zweiten Datenträger.

Elektronisch empfangene Rechnungen (E-Rechnungen) musst du elektronisch aufbewahren; ein Ausdruck reicht nicht.

Seit dem 1. Januar 2027 darfst du auch Jahresabschluss und Eröffnungsbilanz allein digital aufbewahren ([§ 147 Abs. 2 AO, § 257 Abs. 3 HGB](https://www.recht.bund.de/bgbl/1/2026/412/VO.html), BGBl. 2026 I Nr. 412). Das gilt für alle Unterlagen, deren Frist an dem Tag noch lief.

- Die Datei muss mit dem Abschluss, dem Beleg oder dem Brief aus Papier bildlich übereinstimmen. Für das unterschriebene Exemplar heißt das: vollständig scannen, mit Unterschrift und Datum.
- Sie muss die ganze Frist über lesbar und auswertbar bleiben.
- Vom Zoll bleiben zwei Arten im Original: amtliche Urkunden und Präferenznachweise, die von Hand zu unterschreiben sind, etwa eine Ursprungserklärung auf der Rechnung.

> [!IMPORTANT]
> Die Fristen haben sich zuletzt geändert und können für dich abweichen. Kläre mit deiner Steuerberatung, wie lange du was aufbewahren musst, bevor du alte Daten löschst.

Das Jahresarchiv ersetzt kein Backup der Datenbank und der Belegdateien (siehe [Backup und Updates](installation-backup.md)).

## Prüfsummen prüfen

`pruefsummen.sha256` hat das Format von `sha256sum`. Nach dem Entpacken im Archivordner:

```sh
sha256sum -c pruefsummen.sha256           # Linux
shasum -a 256 -c pruefsummen.sha256       # macOS
```

Unter Windows berechnest du den Hash einzelner Dateien in PowerShell mit `Get-FileHash -Algorithm SHA256 <Datei>` und vergleichst ihn mit der Zeile in `pruefsummen.sha256`.

Zusätzlich stehen in `rechnungen.csv` und `belege.csv` die SHA-256-Werte, die Haben beim Festschreiben bzw. Hochladen berechnet hat. Sie müssen zu den Dateien im Archiv passen; so siehst du, dass sich seitdem nichts verändert hat.

## Änderungsprotokoll prüfen

Unter **Einstellungen › Prüfung und Betrieb › Änderungsprotokoll prüfen** rechnet „Kette prüfen“ die Hash-Kette des Audit-Logs und die Siegel aller festgeschriebenen Datensätze nach.

Sie zeigt die Prüfsumme der Trigger und Funktionen zum Vergleich mit den Versionshinweisen und gleicht das Journal mit Umsatzsteuer und EÜR ab ([Abgleich](buchhaltung-abgleich.md)).

In das Feld darunter fügst du einen aufbewahrten Prüfwert ein, etwa aus `protokoll/pruefwert.txt` oder aus der wöchentlichen Mail, und vergleichst ihn mit dem Protokoll. Was die Prüfung erkennt und was nicht, steht unter [Manipulationserkennung: Hash-Kette und Siegel](buchhaltung-siegel.md).

Die Karte **Version** daneben zeigt die installierte und die neueste stabile Version und unter **Eingesetzte Versionen** den Verlauf der Haben- und PostgreSQL-Versionen. Abschalten lässt sich die Abfrage mit `HABEN_UPDATE_CHECK` ([Umgebungsvariablen](installation-konfiguration.md#umgebungsvariablen)).

## index.xml für die Prüfsoftware

Bei einer Außenprüfung kann die Finanzverwaltung die Daten auf einem Datenträger verlangen (Datenüberlassung, Z3, § 147 Abs. 6 AO).

Prüfsoftware wie IDEA liest sie ohne Handarbeit ein, wenn eine Beschreibungsdatei `index.xml` nach dem Beschreibungsstandard der Finanzverwaltung (GDPdU, Version 1.6 von 2019) dabeiliegt.

Das Jahresarchiv enthält sie für jede CSV-Datei, die Haben selbst erzeugt, mit Zeichensatz, Trennzeichen und jeder Spalte; pro Jahr eine eigene.

Die Dateistruktur beschreibt `gdpdu-01-03-2019.dtd`. Sie liegt unverändert daneben, wie der Standard es verlangt: Beide Dateien gehören zusammen auf den Datenträger.

Es ist die Fassung, die CaseWare Germany zum [Beschreibungsstandard](https://www.caseware.com/de/beschreibungsstandard) veröffentlicht; die Rechte daran liegen dort. Die Tests prüfen die erzeugte `index.xml` gegen diese DTD.

Verlangt die Prüfung nur Daten bestimmter Zeiträume, lädst du sie unter [Exporte](exporte-zeitraum.md#daten-für-die-betriebsprüfung).

> [!WARNING]
> **Ungeprüft:** Ob IDEA oder eine andere Prüfsoftware die `index.xml` annimmt, hat niemand ausprobiert.
>
> Offen ist auch, ob sie das Byte Order Mark am Anfang der CSV-Dateien, leere Zahl- und Datumsfelder und negative Beträge mit Minus verträgt. Beziehungen zwischen Tabellen beschreibt die Datei nicht.
