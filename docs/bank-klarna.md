---
title: "Klarna: Auszahlungen einlesen oder abrufen"
description: >-
  Zahlungen, Gebühren, Erstattungen und Auszahlungen von Klarna aus dem CSV-Bericht oder über die Schnittstelle in ein eigenes Konto holen, auch mit einbehaltenen Beträgen.
---

# Klarna

Klarna sammelt deine Verkäufe und zahlt sie in Abständen aus, abzüglich Gebühren, Erstattungen und Rückbelastungen. OpenBuch liest jede Auszahlung mit ihren einzelnen Bewegungen, entweder aus dem Bericht oder über die Schnittstelle. Beides geht unter **Einstellungen › Bank › Konten hinzufügen › Zahlungsdienstleister hinzufügen**, Anbieter **Klarna**.

Jede Zahlung steht mit vollem Betrag und Bestellnummer da, die Gebühr als eigene Zeile und die Auszahlung als Abgang. Alles trägt den Tag der Auszahlung, weil du vorher nicht über das Geld verfügst. Ordnest du die Auszahlung dem Eingang auf dem Bankkonto zu, steht das Konto wieder auf null. Die Referenz der Auszahlung steht in beiden Zeilen.

## Datei: der Bericht zur Auszahlung

1. Im [Klarna-Portal](https://portal.klarna.com) unter **Abrechnungen** eine Auszahlung wählen und den Bericht als **CSV** herunterladen.
2. In OpenBuch die Datei beim Klarna-Konto über **Datei importieren** ablegen, mehrere auf einmal sind möglich.

Der Bericht braucht oben die Zusammenfassung mit dem ausgezahlten Betrag. Hast du im Klarna-Portal eigene Spalten eingestellt, lass Art (`type`), Betrag, Bestellung (`order_id`), Buchungsdatum (`capture_date`, ISO 8601) und die Umsatzsteuer (`tax_amount`) dabei. Fehlt eine davon, nennt der Import sie.

Ein Bericht darf bis zu 100.000 Zeilen und 20 MB groß sein. Eine größere Auszahlung holst du über die Schnittstelle.

## Schnittstelle: automatisch abrufen

1. Im Klarna-Portal einen API-Schlüssel für die Produktion anlegen. Er beginnt mit `klarna_live_api_`.
2. In OpenBuch **Klarna** wählen, den Schlüssel eintragen und **Zugang prüfen**.

Ältere Zugangsdaten bestehen aus Benutzername und Passwort, etwa die deines Webshops. Trag dann beides ein. OpenBuch liest nur die Auszahlungen und löst bei Klarna nichts aus. Dafür muss dort mindestens eine Auszahlung aus dem letzten Jahr stehen.

Kommt eine Auszahlung über Datei und Abruf, erkennt OpenBuch ihre Zeilen wieder und legt sie nicht doppelt an. Dafür zählen Referenz der Auszahlung, Art, Bestellung, Zeitpunkt und Betrag.

## Mehrere Händler

Verkaufst du bei Klarna unter mehreren Händlernummern, leg für jede ein eigenes Konto an. Ein Konto nimmt nur Auszahlungen einer Händlernummer an, aus der Datei wie aus dem Abruf.

## Einbehaltene und verrechnete Beträge

| Fall | So steht es im Konto |
| --- | --- |
| Klarna behält eine Reserve ein | Der Betrag bleibt im Guthaben stehen, der Import nennt ihn |
| Klarna gibt die Reserve frei | Sie geht mit der Auszahlung heraus |
| Abzüge sind höher als die Verkäufe | Das Konto steht im Minus, bis Klarna es mit der nächsten Auszahlung verrechnet |
| Reklamation verloren, Rückbelastung | eigene Zeile als Rückbelastung |
| Gebühr erstattet | eigene Zeile als Gebühr mit Plus |

## Umsatzsteuer auf die Gebühren

Berechnet Klarna Umsatzsteuer auf die Gebühr, steckt sie in der Gebührenzeile. Den Vorsteuerabzug bekommst du mit der Rechnung: Lade sie an einer Gebühr hoch, OpenBuch ordnet ihr [alle Gebühren des Monats](bank-gebuehren.md#sammelrechnung-der-gebühren) zu.

Schickt dir Klarna die Gebühren als getrennte Rechnung, enthält die Auszahlung nur die Zahlungen. Den Bericht dieser Gebührenrechnung nimmt OpenBuch nicht an, weil er im Guthaben nichts bewegt.

## Grenzen

- Nur Euro. Auszahlungen in anderen Währungen bleiben draußen und stehen in den Meldungen.
- Ergeben die Bewegungen nicht genau den ausgezahlten Betrag, übernimmt OpenBuch nichts aus dieser Auszahlung und meldet sie. Zahlt Klarna nichts aus, müssen sie die Summen der Zusammenfassung ergeben.
- Die Testumgebung von Klarna lässt sich nicht verbinden.

Den Aufbau des Berichts beschreibt Klarna unter [Settlement files](https://docs.klarna.com/acquirer/klarna/after-payments/settlements/settlement-files/), die Schnittstelle unter [Settlements API](https://docs.klarna.com/api/settlements/).
