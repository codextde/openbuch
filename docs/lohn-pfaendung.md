---
title: "Lohnpfändung"
description: >-
  Pfändung, Unterhalt, Lohnabtretung und Insolvenz abrechnen: pfändbarer Teil des Lohns, mehrere Gläubiger, Restforderung,
  Erklärung an den Gläubiger, Überweisung und Grenzen.
---

# Lohnpfändung

Kommt ein Pfändungs- und Überweisungsbeschluss, darfst du den pfändbaren Teil des Lohns nicht mehr auszahlen. Du trägst ihn auf der Seite der Person unter **Pfändungen** ein. OpenBuch rechnet dann jeden Monat, was an den Gläubiger geht, zieht es nach dem Netto ab und stellt die [Überweisung](lohn-buchung.md#zahlungen-an-dritte) bereit.

## Eintragen

- **Art:** Pfändung, Pfändung wegen Unterhalt, Lohnabtretung oder Insolvenzverfahren.
- **Zugestellt am:** Der Tag bestimmt den Rang. Bei mehreren Gläubigern kommt der frühere zuerst (§ 804 Abs. 3 ZPO), bei einer Abtretung zählt der Tag des Vertrags. Kamen mehrere am selben Tag, fragt der Dialog nach der **Uhrzeit**; sie zählt, wenn du sie bei allen einträgst.
- **Forderung:** mit Zinsen und Kosten. OpenBuch zeigt, was noch offen ist, und hört auf, wenn sie bezahlt ist. Ohne Betrag läuft der Einbehalt weiter, etwa in der Insolvenz.
- **Unterhaltspflichten:** Ehe und Kinder, für die die Person tatsächlich zahlt. Jede hebt den unpfändbaren Teil an.
- **Freibetrag laut Beschluss:** bei Unterhalt Pflicht. Der Person bleibt, was das Gericht festgesetzt hat, aber nie mehr als nach der Tabelle (§ 850d Abs. 1 ZPO). Deshalb zählen auch hier die Unterhaltspflichten.
- **Fester Betrag im Monat:** ersetzt die Rechnung, etwa nach einer Einigung mit dem Gläubiger oder in einem Fall, den OpenBuch [nicht rechnet](#was-openbuch-nicht-rechnet).

Eine Pfändung gilt frühestens ab dem Lohn nach der letzten festgeschriebenen Abrechnung. Ist schon Lohn einbehalten, lässt sie sich nicht mehr löschen; du trägst den letzten Lohn ein.

Verlangt der Gläubiger es, erklärst du ihm binnen zwei Wochen nach der Zustellung, ob du die Forderung anerkennst und ob es andere Pfändungen gibt (§ 840 ZPO). OpenBuch zeigt die Frist, bis du den Tag der Erklärung einträgst.

## Wie OpenBuch rechnet

1. **Unpfändbares** bleibt mit seinem Bruttobetrag außen vor: die Hälfte der Überstunden, Urlaubsgeld, Jubiläumsgeld, Weihnachtsgeld bis zur Hälfte des Freibetrags und steuerfreie Zuschläge für Nacht, Sonntag und Feiertag (§ 850a ZPO). Bei Unterhalt ist von Überstunden, Urlaubs-, Jubiläums- und Weihnachtsgeld nur die Hälfte davon geschützt. Fließt ein Teil in die [Betriebsrente](lohn-betriebsrente.md), ist höchstens der Rest unpfändbar.
2. **Netto:** Steuern und Beiträge werden nur auf den übrigen Lohn gerechnet (Bundesarbeitsgericht, Urteil vom 17. April 2013, 10 AZR 59/12). Vermögenswirksame Leistungen und eigene Beiträge zur privaten Krankenversicherung gehen ab. Ein Sachbezug zählt mit (§ 850e Nr. 3 ZPO), beim [Dienstwagen](lohn-dienstwagen.md) aber nur der Wert der Privatfahrten: Was für den Weg zur Arbeit zu versteuern ist, ist kein Einkommen (Bundesarbeitsgericht, Urteil vom 31. Mai 2023, 5 AZR 273/22).
3. **Tabelle:** Vom Netto, auf 10 € abgerundet, ist über dem Freibetrag ein fester Teil pfändbar (§ 850c ZPO). Die Freibeträge ändern sich jedes Jahr zum 1. Juli.
4. **Reihenfolge:** Der erste Gläubiger bekommt seinen Betrag, der nächste, was seine eigene Rechnung darüber hinaus lässt. Unterhalt nimmt zuerst das Mehr, das nur er erreicht (§ 850e Nr. 4 ZPO). Zusammen bleibt der Person dabei mindestens der Freibetrag des Gerichts. Gleichzeitig zugestellte Pfändungen teilen nach der Höhe ihrer Forderungen.

Bei 2.500,00 € Netto ohne Unterhaltspflicht sind im Oktober 2026 638,82 € pfändbar. Jede Abrechnung nennt das maßgebende Netto und die Restforderung.

Ein [Abschlag oder Vorschuss](lohn-bezuege.md#vorschuss-und-abschlag) mindert den Anteil der Gläubiger nicht: Er zählt zu dem, was der Person bleibt (Bundesarbeitsgericht, Urteil vom 11. Februar 1987, 4 AZR 144/86). Hat die Person schon mehr bekommen, wird der Unterschied zum Vorschuss, den OpenBuch mit den nächsten Löhnen verrechnet.

### Zuschüsse und Zulagen

Zuschüsse zur Fahrkarte, zum Weg zur Arbeit und zum Kindergarten zählen voll mit. Ob das so sein muss, ist nicht geklärt: Unpfändbar sind Aufwandsentschädigungen im üblichen Rahmen (§ 850a Nr. 3 ZPO) und Geld, das nur für einen bestimmten Zweck gezahlt wird (§ 851 ZPO mit § 399 BGB). Ein Urteil des Bundesarbeitsgerichts oder des Bundesgerichtshofs zu diesen Zuschüssen haben wir nicht gefunden.

Hältst du einen Bezug für geschützt, setz beim [Eintragen](lohn-bezuege.md) den Haken **Unpfändbar**; dann bleibt er ganz außen vor, auch bei Unterhalt. Das Feld erscheint bei Personen mit einer Pfändung. Es passt auch für Gefahren-, Schmutz- und Erschwerniszulagen, für Beihilfen zu Geburt und Heirat (§ 850a Nr. 5 ZPO) und für eigene Lohnarten. Kläre einen Zweifel mit dem Gläubiger oder dem Vollstreckungsgericht: Zahlst du zu wenig an ihn, haftest du für den Rest.

### Kurzarbeitergeld

In der [Kurzarbeit](lohn-kurzarbeit.md) rechnet OpenBuch den pfändbaren Teil nur aus dem gekürzten Lohn. Das Kurzarbeitergeld ist eine Sozialleistung und bleibt außen vor. Es gehört dazu, wenn der Beschluss es nennt (§ 54 Abs. 4 SGB I, § 108 Abs. 2 SGB III). Mit dem Lohn zusammengerechnet wird es nur, wenn das Gericht das anordnet (§ 850e Nr. 2a ZPO). In beiden Fällen trägst du für den Monat den festen Betrag ein. Die Abrechnung weist darauf hin.

## Nach einer Korrektur

[Korrigierst](lohn-korrektur.md) du einen Monat, dessen Überweisung schon draußen ist, geht das Geld nicht verloren:

- Vor dem Festschreiben zeigt die Korrektur je Empfänger, was sich ändert.
- Ist zu viel überwiesen, steht der Empfänger in den [Zahlungen an Dritte](lohn-buchung.md#zahlungen-an-dritte) mit einem **Guthaben**, auch wenn die neue Abrechnung nichts mehr einbehält.
- Auf die Forderung zählt, was der Gläubiger wirklich hat. Zahlt er es zurück, erhöhst du die Forderung um diesen Betrag.

Bei 300 € Forderung und 120,82 € Überweisung bleiben also 179,18 € offen, auch wenn nach der Korrektur für den Monat nichts mehr pfändbar ist.

## Was OpenBuch nicht rechnet

- eine Abfindung nach § 850i ZPO: Hier legt das Gericht auf Antrag fest, was der Person bleibt. Trag für den Monat den festen Betrag ein,
- mehrere Einkommen, die das Gericht zusammenrechnet (§ 850e Nr. 2 ZPO), und Lohn, der auf ein Pfändungsschutzkonto geht; auch dafür ist der feste Betrag da,
- beherrschende Gesellschafter in der Geschäftsführung, die freiwillig gesetzlich krankenversichert sind: Ihre eigenen Beiträge mindern das Netto (§ 850e Nr. 1 Satz 2 ZPO), OpenBuch kennt sie aber nicht. Trag den festen Betrag ein; dasselbe gilt neben Beiträgen zu einem [Versorgungswerk](lohn-besondere-gruppen.md#versorgungswerk),
- den Rang mehrerer Unterhaltsberechtigter (§ 850d Abs. 2 ZPO, § 1609 BGB): OpenBuch geht nach der Zustellung und weist darauf hin,
- die Erklärung an den Gläubiger selbst.

Die Buchung ist ein Abzug vom Netto auf „Verbindlichkeiten für Einbehaltungen von Arbeitnehmern“ (SKR03 1748, SKR04 3725). Die Zahlung ordnest du im [Bankabgleich](bank-abgleich.md) als **Einbehalte vom Lohn an Dritte** zu.
