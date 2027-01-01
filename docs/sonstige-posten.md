---
title: "Sonstige Posten: Kautionen, durchlaufende Gelder und Darlehen unter Gesellschaftern"
description: >-
  Geld, das weder Rechnung noch Beleg ist: Kautionen erhalten und gezahlt, durchlaufende Posten, verliehenes Geld,
  Gesellschafterdarlehen und Anzahlungen ohne Rechnung, mit offenem Bestand und Alter.
---

# Sonstige Posten

Unter **Geld › Sonstige Posten** steht, was außerhalb von Rechnungen und Belegen offen ist: wem du Geld schuldest, wer dir welches schuldet und seit wann. Die Zahlung selbst ändert deinen Gewinn nicht.

| Art | Wofür | Konto SKR03 | SKR04 |
| --- | --- | --- | --- |
| Kaution erhalten | Du hältst Geld als Sicherheit, etwa von einem Mieter | 1732 | 3550 |
| Kaution gezahlt | Du hast eine Sicherheit hinterlegt, etwa für das Büro | 1525 | 1350 |
| Durchlaufender Posten | Geld, das du im Namen eines anderen einnimmst oder zahlst | 1592 | 1374 |
| Darlehen gegeben | Der Betrieb hat Geld verliehen | 1550 | 1360 |
| Darlehen vom Gesellschafter | nur GmbH und UG, nach Restlaufzeit | 0731, 0740, 0750 | 3511, 3514, 3517 |
| Darlehen an Gesellschafter | nur GmbH und UG | 1381 | 1307 |
| Einlage eines stillen Gesellschafters | nur mit Bilanz ([Stille Gesellschaft](stille-gesellschaft.md)) | 0760 | 3520 |
| Rückforderung an Lieferanten | Du hast [doppelt](bank-abgleich.md#doppelt-bezahlt) oder zu viel gezahlt und bekommst Geld zurück | 1500 | 1300 |
| Anzahlung ohne Rechnung | nur mit Bilanz ([Geleistete Anzahlungen](anzahlungen-geleistet.md)) | 1510 | 1180 |

In einer Personengesellschaft (GbR, PartG, OHG, KG, GmbH & Co. KG) ordnest du Geld der Gesellschafter im Bankabgleich als [Einlage oder Entnahme](bank-privatkonto.md) zu. Ein verzinstes Darlehen eines Gesellschafters gehört dort zu seinem Sonderbetriebsvermögen, das OpenBuch nicht führt. Auch Darlehen der Mitglieder an ihre Genossenschaft führt OpenBuch nicht.

Bankkredite führst du weiter unter [Darlehen](bank-darlehen.md).

## Posten anlegen

1. **Posten anlegen**, Art wählen und einen Namen geben, an dem du ihn in der Bank erkennst, etwa „Mietkaution Büro“.
2. Mit wem, Beginn und, wenn vereinbart, Ende, Betrag und Zinssatz eintragen. Ist das Ende vorbei und noch etwas offen, sagt es die Liste.
3. War der Betrag schon offen, bevor du mit OpenBuch angefangen hast, hakst du das an und trägst ihn mit seinem Datum ein. Gebucht wird dabei nichts; bilanzierst du, gehört er in die Eröffnung.

Vertrag oder Übergabeprotokoll legst du auf der Seite des Postens unter **Unterlagen** ab. Löschen lässt sich ein Posten nur, solange nichts darauf gebucht ist.

## Zahlungen zuordnen

Im [Bankabgleich](bank.md) wählst du **Direkt buchen › Kaution, Darlehen oder anderer Posten** und den Posten. Das geht auch in Teilen und mit **Aufteilen**, etwa für Tilgung und Zinsen in einer Zahlung. OpenBuch schlägt den Posten vor, den der Verwendungszweck nennt oder dessen offener Betrag passt. Mehr zurückzahlen, als offen ist, geht nicht.

Bar gezahlt? **Bar buchen** legt die Zeile im [Kassenbuch](kasse.md) an; dort stornierst du sie auch.

## Kaution mit Schaden

Behältst du von einer erhaltenen Kaution etwas für einen Schaden, buchst du **Teil einbehalten** mit Betrag und Grund. Das ist Schadenersatz und damit ein Ertrag ohne Umsatzsteuer (Abschnitt 1.3 UStAE), Konto 2742 bzw. 4970. Den Rest zahlst du zurück. Verrechnest du statt eines Schadens eine offene Miete oder Leistung, schreib dafür eine Rechnung: Sie ist umsatzsteuerlich Entgelt.

Behält die andere Seite etwas von deiner Kaution, wählst du dazu die Ausgabe, etwa Miete oder Reparatur.

Eine Kaution, die du mit einer [Rechnung verlangt](rechnungen-positionen.md#kaution) hast, erscheint unter **Kautionen aus deinen Rechnungen**. Ist die Rechnung bezahlt, machst du daraus mit **Als Posten führen** einen Posten.

## Durchlaufende Posten

Durchlaufend ist nur Geld, das du im Namen **und** für Rechnung eines anderen einnimmst und weitergibst, etwa Gerichtskosten für einen Mandanten (§ 4 Abs. 3 Satz 2 EStG, § 10 Abs. 1 Satz 4 UStG). Legst du Kosten im eigenen Namen aus und stellst sie weiter, sind sie Ausgabe und Einnahme. Nach drei Monaten ohne Ausgleich fragt die Liste nach.

## Darlehen

Für verliehenes Geld und Gesellschafterdarlehen trägst du den Zinssatz ein.

- **Gezahlte Zinsen** ordnest du im Bankabgleich mit **Wofür: Zinsen** zu. Beim Darlehen vom Gesellschafter gehen sie auf 2114 bzw. 7316, sonst auf 2650 bzw. 7100.
- **Zugeschriebene Zinsen** buchst du mit **Zinsen zuschreiben**; **Ausrechnen** nimmt den offenen Betrag jedes Tages und 365 Tage im Jahr und zieht ab, was in dieser Zeit schon an Zinsen gebucht ist. Das gibt es nur mit Bilanz: In der EÜR zählen Zinsen, wenn sie gezahlt sind (§ 11 EStG).
- **Beleg damit bezahlt:** Der Gesellschafter hat eine Rechnung direkt beglichen. Der Beleg ist bezahlt, das Darlehen wächst um den Betrag. Aufheben lässt sich das am Beleg.

Beim Gesellschafterdarlehen nennt die Seite, was steuerlich gilt: fremdüblicher Zins, Hinzurechnung bei der Gewerbesteuer, Zinsschranke und wann Kapitalertragsteuer anfällt. Die Hinzurechnung rechnet OpenBuch in der Steuerberechnung mit, die übrigen Punkte prüfst du mit deiner Steuerberatung.

## Zum Jahresende

Im [Jahresabschluss](gmbh-abschluss-bilanz.md) stehen unter den Restlaufzeiten Hinweise, wenn ein Posten nach seinem Ende noch offen ist oder die Posten nicht zu den Salden ihrer Konten passen. Gesellschafterdarlehen erscheinen dort mit Namen und Bestand; du trägst ein, was erst nach dem Ende des Folgejahres fällig ist.

## Grenzen

- Beträge nur in Euro.
- Hängt der Zins eines Darlehens vom Gewinn ab, bucht OpenBuch die Kapitalertragsteuer nicht (§ 43 Abs. 1 Satz 1 Nr. 3 EStG).
- Unverzinsliche Darlehen werden nicht abgezinst (§ 6 Abs. 1 Nr. 3 EStG).
