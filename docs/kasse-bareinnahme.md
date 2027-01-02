---
title: "Kasse: Bareinnahme ohne Rechnung"
description: >-
  Barverkäufe an Privatkunden einzeln oder als Tagessumme eintragen, mit Steuerbehandlung, Buchung und Storno.
---

# Bareinnahme ohne Rechnung

Verkaufst du bar an Privatkunden, etwa am Marktstand, brauchst du keine Rechnung (§ 14 Abs. 2 Satz 1 Nr. 2 UStG regelt die Pflicht nur gegenüber Unternehmern und juristischen Personen).

Solche Einnahmen trägst du unter **Eintragen** mit der Art **Bareinnahme ohne Rechnung** ein, einzeln oder als Tagessumme:

Mit einer echten [Ladenkasse](ladenkasse-verkaufen.md) in Betrieb verkaufst du dort, damit die TSE den Verkauf aufzeichnet. Das Kassenbuch nimmt ihn dann nicht mehr an. Trägst du Bargeld aus der Zeit davor nach, schreibst du dazu, warum erst jetzt.

## So trägst du sie ein

1. **Datum** der Bareinnahme und **Betrag** (brutto, wie kassiert).
2. **Umsatzsteuer** wählen (siehe unten). Mit eingeschalteten Sphären heißt das Feld **Einnahme und Umsatzsteuer**.
3. **KOST1** und **KOST2**, wenn du [Kostenstellen](buchhaltung-kostenstellen.md) angelegt hast. Mit eingeschalteten [Sphären](buchhaltung-sphaeren.md) ist eine KOST1 mit Sphäre Pflicht, KOST2 bleibt freiwillig.
4. **Notiz**, etwa „Weihnachtsmarkt 28.11., Tagessumme“. Sie ist Pflicht: Ohne Rechnung ist sie der Nachweis, wofür das Geld kam. Die Einzelaufzeichnungen (Kassenzettel, Strichliste) bewahrst du dazu auf.

## Buchung je Auswahl

| Auswahl | Buchung SKR03 (SKR04) | Voranmeldung | EÜR |
| --- | --- | --- | --- |
| Regulär 19 % | 1000 Kasse (1600) an 8400 Erlöse 19 % (4400) und 1776 Umsatzsteuer 19 % (3806) | Kz 81 | steuerpflichtige Einnahme netto, vereinnahmte Umsatzsteuer |
| Regulär 7 % | 1000 (1600) an 8300 Erlöse 7 % (4300) und 1771 Umsatzsteuer 7 % (3801) | Kz 86 | ebenso |
| Regulär 0 % (Photovoltaik, § 12 Abs. 3 UStG), ab 2023 | 1000 (1600) an 8290 Erlöse 0 % USt (4290) | Kz 87 | umsatzsteuerfreie Einnahme |
| Kleinunternehmer (§ 19 UStG) | 1000 (1600) an 8192 Erlöse Kleinunternehmer (4184) | keine | Einnahme als Kleinunternehmer |
| steuerfrei (§ 4 Nr. 8 bis 29 UStG) | 1000 (1600) an 8100 steuerfreie Umsätze (4100) | Kz 48 | umsatzsteuerfreie Einnahme |
| EU: Ware, digitale oder andere Leistung mit Steuer des Ziellands ([One-Stop-Shop](one-stop-shop.md#ohne-rechnung)) | 1000 (1600) an 8320, 8331 oder 8339 (4320, 4331, 4339) und die Steuer des Landes 1767, 1728 oder 1768 (3817, 3798, 3818) | Kz 45, im Zeitraum der Leistung | Einnahme samt Steuer |
| Spende (erhalten), Zuschuss (ohne Gegenleistung) | 1000 (1600) an 8603 Sonstige betriebliche Erträge (4830) | keine | entfällt (GmbH und UG) |

## Was dabei gilt

- **Zeitpunkt:** gebucht am Tag der Bareinnahme, bei Ist- wie bei Soll-Versteuerung; beim Barverkauf fallen Leistung und Zahlung zusammen (§ 13 Abs. 1 Nr. 1 UStG).

    Die Umsatzsteuer ist sofort fällig, nicht erst „nicht fällig“ wie bei einer Rechnung mit Ist-Versteuerung. So bucht auch [Direkt buchen](bank-kategorie.md) im Bankabgleich eine Zahlung ohne Rechnung.
- **Steuer des Ziellands** steht zur Wahl, sobald der [One-Stop-Shop](one-stop-shop.md) eingetragen ist. Du wählst dazu Land, Satz und Leistungsdatum; in der [Tageseinnahme](kasse-laden.md#tageseinnahme-eintragen) und beim Mehrbetrag zu einer Rechnung gibt es sie nicht.
- **Versand an Privatkunden in ein anderes EU-Land:** Bei 19 % und 7 % gibst du unter **Privatkunde in einem anderen EU-Land** das Land an. Der Verkauf zählt dann zur [Schwelle von 10.000 €](umsatzsteuer.md#privatkunden-in-anderen-eu-ländern).
- **Konto der Kleinunternehmererlöse:** Für Buchungsjahre bis 2024 steht statt 8192 bzw. 4184 das Konto 8195 bzw. 4185 ([Neue Ausgabe des Kontenrahmens](buchhaltung-kontenrahmen.md#neue-ausgabe-des-kontenrahmens)).
- **Kleinunternehmer** wählen „Kleinunternehmer“; wer es im Monat der Bareinnahme nicht ist, bekommt diese Wahl nicht und Haben lehnt sie ab, ebenso 19 %, 7 % oder 0 % (Photovoltaik) als Kleinunternehmer.
- **Steuerfrei** gilt nur für Umsätze nach § 4 Nr. 8 bis 29 UStG, etwa Heilbehandlung oder Unterricht, ohne Vorsteuerabzug. Innergemeinschaftliche Lieferungen und Ausfuhren brauchen Rechnung und Nachweise und bleiben bei den [Rechnungen](rechnungen.md).
- **Spende und Zuschuss** gibt es nur mit eingeschalteten [Sphären](buchhaltung-sphaeren.md). Was dazugehört, was nicht und warum die Konten mit der Steuerberatung abzustimmen sind, steht unter [Spende und Zuschuss](bank-kategorie.md#spende-und-zuschuss).
    - Spende: Bei der Sammlung am Sommerfest kommen 180,00 € in die Büchse.
    - Zuschuss: Der Förderverein gibt 100,00 € bar für die laufende Jugendarbeit.
- **Storno** wie bei jeder Zeile: Gegenzeile mit neuer Nummer und heutigem Datum, Gegenbuchung mit derselben Behandlung und denselben Kostenstellen, auch wenn sie inzwischen archiviert sind; die Umsatzsteuer geht im Monat des Stornos zurück.
