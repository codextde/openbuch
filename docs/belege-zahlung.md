---
title: "Zahlung am Beleg: Skonto, Abbuchung, bar bezahlt"
description: >-
  Skonto, IBAN und angekündigte Abbuchung am Beleg eintragen, einen Beleg auf Rechnung später bar oder privat bezahlen
  und den GiroCode am Handy nutzen.
---

# Zahlung am Beleg

Wie du beim Buchen festlegst, womit ein Beleg bezahlt ist, steht unter [Belege bezahlen](belege-bezahlen.md). Diese Seite beschreibt, was OpenBuch danach kann.

## Skonto, IBAN oder Abbuchung eintragen

Unter **Bezahlung** trägst du nach, was auf dem Beleg steht. Gebucht wird daraus nichts, deshalb geht es auch am gebuchten Beleg.

- **Skonto:** Satz, Frist und, wenn es nicht für alles gilt, der Betrag. Steht das Skonto im Text der PDF, schlägt OpenBuch es vor. E-Rechnungen liefern es selbst mit. SEPA-Datei und GiroCode bieten den gekürzten Betrag an, solange die Frist läuft.
- **IBAN des Lieferanten:** gilt nur für diesen Beleg. Kennt der Kontakt eine andere, fragt OpenBuch nach, siehe [Abweichende IBAN](belege-iban.md).
- **Der Lieferant bucht ab:** Der Beleg bleibt offen, bis die Abbuchung zugeordnet ist. Unter **Überweisungen** steht er nicht, damit du ihn nicht doppelt bezahlst. Mit einem Tag meldet OpenBuch, wenn die Abbuchung eine Woche danach noch fehlt.

Die **Übersicht** [erinnert](belege-ueberweisen.md#erinnerung-an-skonto-und-fälligkeit), wenn ein Skonto abläuft, und zeigt, welche Abbuchung ausbleibt.

## Mit Skonto bezahlt

Fehlt am Bankumsatz genau das Skonto des Belegs, schlägt der [Bankabgleich](bank-abgleich.md) ihn trotzdem vor und bucht den Rest als erhaltenes Skonto. Die Vorsteuer sinkt im Monat der Zahlung mit (§ 17 Abs. 1 UStG). Solche Vorschläge bestätigst du immer selbst.

## Später bar oder privat bezahlt

Hast du einen Beleg über das Geschäftskonto gebucht und dann doch bar oder privat bezahlt, wähle am Beleg **Zahlung erfassen …**: Weg, Tag und Betrag. Ein kleinerer Betrag lässt den Rest offen, auf Wunsch gilt er als Skonto.

- **Bar** bekommt eine Zeile im [Kassenbuch](kasse.md), **privat** zählt als Einlage, in GmbH und UG als Schuld beim Gesellschafter.
- In der EÜR zählt die Ausgabe am Tag der Zahlung (§ 11 Abs. 2 EStG). Die Vorsteuer bleibt im Monat des Belegs.
- Zahlst du vor der Leistung, zählt die Vorsteuer mit der Zahlung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG). Bei § 13b entsteht dann auch die Steuer, die du schuldest (§ 13b Abs. 4 Satz 2 UStG).
- **Stornieren …** an der Zahlung bucht sie mit heutigem Datum zurück. Der Beleg ist danach wieder offen.
- **Nicht möglich** bei Belegen in Fremdwährung und wenn das Jahr einer noch ausstehenden Leistung schon abgeschlossen ist. Bezahle sie über die Bank.

## GiroCode am Handy

Den eigenen Bildschirm kannst du nicht scannen. Unter dem Code stehen deshalb **IBAN kopieren**, **Betrag kopieren** und, wo das Handy es erlaubt, **Code teilen** für die Banking-App.
