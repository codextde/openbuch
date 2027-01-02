---
title: "DATEV: Belegbilder, Nachbuchungen, Anpassungen"
description: >-
  Belegbilder zum Buchungsstapel oder allein übergeben, nur Nachbuchungen exportieren und den Stapel an die
  Kanzlei anpassen.
---

# Belegbilder und Anpassungen für DATEV

Mit **Mit Belegbildern** lädst du zum Buchungsstapel ein ZIP mit den Originaldateien herunter. Es hat den Aufbau der [DATEV XML-Schnittstelle online](https://developer.datev.de/de/file-formats/details/datev-xml-interface-online) in Version 6.0: Die Kanzlei lädt es mit DATEV Belegtransfer oder in DATEV Unternehmen online hoch. Jede Buchung im Stapel verweist über die Spalte **Beleglink** auf ihr Bild. **Erst die Belege hochladen, dann den Stapel einlesen**, sonst findet DATEV die Bilder nicht.

- **Welche Belege:** die Dateien zu den Buchungen des Zeitraums, also Eingangsbelege, eigene Rechnungen, Belege an Direktbuchungen und an Zeilen des Kassenbuchs. Eine Zahlung hat kein eigenes Bild, es hängt an ihrer Rechnung oder ihrem Beleg.
- **Unverändert:** Haben wandelt nichts um und verkleinert nichts. DATEV nimmt PDF, JPEG, PNG und XML bis 20 MB je Datei. Bilder in WebP oder HEIC und größere Dateien gehen nicht mit; Haben nennt sie unter **Ohne Bild im Paket**.
- **Große Pakete:** Ab 100 MB teilt Haben das ZIP auf, die Größe stellst du unter **Stapel an die Kanzlei anpassen** ein. DATEV nimmt höchstens 465 MB je Paket an.
- **Noch einmal exportieren:** Jeder Beleg behält seine Kennung. DATEV überspringt Bilder, die es schon hat.

**Nur Belege für DATEV** ist der Weg, wenn die Kanzlei selbst bucht. Das ZIP enthält dann alle Rechnungen und Belege mit Datum im Zeitraum, auch noch nicht gebuchte, je Beleg mit Datum, Nummer, Geschäftspartner, Bruttobetrag je Steuersatz und einem Vorschlag für das Konto. Berater- und Mandantennummer braucht es nicht. Nutz für einen Zeitraum nur einen der beiden Wege, sonst liegen der Kanzlei Buchung und Vorschlag doppelt vor.

> [!WARNING]
> Arbeitet die Kanzlei schon mit der neuen Version von DATEV Belege online, kann sie **Nur Belege für DATEV** nicht einlesen. DATEV plant das erst ab dem vierten Quartal 2027. Nimm dann die Belege per E-Mail oder die direkte Übertragung ([Übersicht der Wege](kanzlei-belegversand.md#neue-version-von-datev-belege-online)).

Belege lassen sich auch laufend [von selbst per E-Mail weitergeben](kanzlei-belegversand.md), ohne Paket. Mit einer von DATEV freigegebenen App gehen Buchungen und Belege [direkt hinaus](datev-direkt.md).

## Offene Punkte und Nachbuchungen

Vor dem Download steht, was im Zeitraum noch fehlt: Bankumsätze ohne Zuordnung, nicht gebuchte Belege, Rechnungsentwürfe und ob es überhaupt Buchungen gibt. Der Download geht trotzdem.

Kam nach dem letzten Export etwas dazu, steht unter **Nur die Nachbuchungen** je Monat ein eigener Stapel nur mit diesen Buchungen, mit Belegbildern auch deren ZIP. Danach gilt der Monat wieder als ganz exportiert.

## An die Kanzlei anpassen

Unter **Stapel an die Kanzlei anpassen** stellst du ein, was die Kanzlei anders braucht. Alles wirkt nur in der Datei, nie im Journal, deshalb geht jede Änderung jederzeit, auch für vergangene Zeiträume.

- **Stellen der Sachkonten:** 4 bis 8. Haben füllt die Konten rechts mit Nullen auf (`4920` wird bei sechs Stellen `492000`), Personenkonten haben eine Stelle mehr ([DATEV-Format, Kopfsatz](https://developer.datev.de/de/file-formats/details/datev-format/format-description/header), Feld 14).
- **Leistungsdatum:** füllt die Spalten **Leistungsdatum** und **Datum Zuord. Steuerperiode**. Die Kanzlei muss es in ihrem Rechnungswesen freigeschaltet haben. Für Buchungen mit Leistung im zweiten Halbjahr 2020 bleibt es leer.
- **USt-IdNr.:** steht bei innergemeinschaftlichen Lieferungen und Leistungen nach § 13b an Kunden in der EU in der Spalte **EU-Land u. UStID**, damit die Kanzlei die Zusammenfassende Meldung abgleichen kann.
- **Konten der Kanzlei:** Führt sie ein Konto unter einer anderen Nummer, etwa dein Bankkonto, trägst du ihre Nummer ein. Das geht auch nach der ersten Buchung.

    Erlös-, Wareneingangs- und Steuerkonten, an deren Nummer DATEV die Steuer oder die Zeile der Umsatzsteuer-Voranmeldung erkennt, behalten ihre Nummer, sonst fehlte die Steuer in DATEV oder stünde doppelt. Rechnet DATEV auf einem eigenen Konto der Kanzlei Steuer, trag es hier ebenso wenig ein: Haben kennt nur die Konten des Standardkontenrahmens.
- **Buchungstext für die Kanzlei:** am Beleg unter den Positionen, höchstens 60 Zeichen. Er ersetzt im Stapel den Text aus Nummer und Lieferant, auch bei einem gebuchten Beleg.
