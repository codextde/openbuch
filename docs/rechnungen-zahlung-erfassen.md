---
title: "Zahlung erfassen: privat, bar, verrechnet oder Bauabzugsteuer"
description: >-
  Geld buchen, das nicht auf dem Geschäftskonto ankam, ein Guthaben des Kunden auszahlen oder mit einer Rechnung verrechnen und einbehaltene
  Bauabzugsteuer eintragen.
---

# Zahlung erfassen

Kommt das Geld zu einer [Rechnung](rechnungen.md) nicht über die Bank, wählst du an der Rechnung unter **Zahlungen** **Zahlung erfassen**. Datum und Betrag sind ausgefüllt; ein kleinerer Betrag lässt den Rest offen. Überweisungen ordnest du weiter im [Bankabgleich](bank-zuordnen.md) zu.

Den Knopf gibt es auch an einer Korrektur und an einem Storno, wenn dein Kunde noch Geld bekommt.

| Weg | Wofür | Was gebucht wird |
| --- | --- | --- |
| **Privat erhalten** oder **Privat ausgezahlt** | Das Geld ging auf dein privates Konto, bar an dich oder aus deiner eigenen Tasche an den Kunden. | Privatentnahme oder Privateinlage; in GmbH und UG das Verrechnungskonto des Gesellschafters. In der GbR wählst du den Gesellschafter. |
| **Bar in die Kasse** oder **Bar aus der Kasse** | Der Kunde zahlt bar oder bekommt sein Guthaben bar. | Eine Zeile im [Kassenbuch](kasse-rechnung.md). Mit Skonto oder Trinkgeld erfasst du sie gleich dort. |
| **Verrechnung** | Der Kunde hat ein [Guthaben](#guthaben-verrechnen) und eine offene Rechnung. | Beide Belege gleichen sich über das Verrechnungskonto aus, ohne Geld. |
| **Bauabzugsteuer** | Der Kunde hat 15 % [einbehalten](#bauabzugsteuer) und ans Finanzamt gezahlt. | Forderung an das Finanzamt, im Einzelunternehmen Privatentnahme. |

Für Umsatzsteuer und EÜR zählt jeder Weg wie eine Zahlung an diesem Tag.

**Zurücknehmen** steht neben der Zahlung. OpenBuch bucht sie mit heutigem Datum zurück, eine Verrechnung an beiden Belegen; **Aufheben** in der Bank macht dasselbe. Eine Barzahlung stornierst du im Kassenbuch.

## Guthaben verrechnen

Zur Auswahl stehen offene Belege desselben Kunden: an einer Rechnung seine Guthaben aus [freier Korrektur](rechnungen-freie-korrektur.md), Rechnungskorrektur oder Storno, an einem Guthaben seine offenen Rechnungen. Verrechnen lässt sich höchstens der kleinere der beiden Beträge und frühestens am Datum des jüngeren Belegs ([§ 387 BGB](https://www.gesetze-im-internet.de/bgb/__387.html)).

Die Umsatzsteuer folgt je Beleg seinem eigenen Steuersatz: Die Rechnung gilt als bezahlt, das Guthaben als zurückgezahlt. Eine Rechnung und ihre eigene Korrektur gleichst du wie bisher unter [Verrechnung](rechnungen-verrechnen.md) aus.

## Bauabzugsteuer

Hat dein Kunde keine gültige [Freistellungsbescheinigung](rechnungen-bau.md#freistellungsbescheinigung-und-bauabzugsteuer) von dir, zahlt er 15 % der Rechnung samt Umsatzsteuer an dein Finanzamt und dir nur den Rest ([§ 48 EStG](https://www.gesetze-im-internet.de/estg/__48.html)).

1. Ordne die Überweisung in der Bank der Rechnung zu. Der Rest bleibt offen.
2. Wähle an der Rechnung **Zahlung erfassen › Bauabzugsteuer**. OpenBuch schlägt 15 % des fälligen Betrags am Tag der letzten Zahlung vor; nach § 13b samt der Umsatzsteuer, die der Kunde schuldet. Einen [Sicherheitseinbehalt](rechnungen-bau.md#sicherheitseinbehalt) rechnet es erst mit, wenn er fällig ist, und zieht schon erfasste Bauabzugsteuer ab. Nimm den Betrag aus der Abrechnung, die er dir geben muss (§ 48a Abs. 2 EStG).

Die Umsatzsteuer schuldest du auf die ganze Rechnung, bei Ist-Versteuerung mit der Zahlung.

- **GmbH, UG und Personengesellschaft:** Der Betrag steht auf 1543 (SKR04 1456) als Forderung an das Finanzamt. Rechnet es ihn auf eine Steuer an, buchst du das [von Hand](buchhaltung-manuell.md) um.
- **Einzelunternehmen:** Er zählt als Privatentnahme, weil er deine Einkommensteuer anzahlt (§ 48c EStG).
