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
- **Zugestellt am:** Der Tag bestimmt den Rang. Bei mehreren Gläubigern kommt der frühere zuerst (§ 804 Abs. 3 ZPO), bei einer Abtretung zählt der Tag des Vertrags.
- **Forderung:** mit Zinsen und Kosten. OpenBuch zeigt, was noch offen ist, und hört auf, wenn sie bezahlt ist. Ohne Betrag läuft der Einbehalt weiter, etwa in der Insolvenz.
- **Unterhaltspflichten:** Ehe und Kinder, für die die Person tatsächlich zahlt. Jede hebt den unpfändbaren Teil an.
- **Freibetrag laut Beschluss:** bei Unterhalt Pflicht. Hier gilt nicht die Tabelle, sondern was das Gericht der Person lässt (§ 850d ZPO).
- **Fester Betrag im Monat:** ersetzt die Rechnung, etwa nach einer Einigung mit dem Gläubiger.

Eine Pfändung gilt frühestens ab dem Lohn nach der letzten festgeschriebenen Abrechnung. Ist schon Lohn einbehalten, lässt sie sich nicht mehr löschen; du trägst den letzten Lohn ein.

Verlangt der Gläubiger es, erklärst du ihm binnen zwei Wochen nach der Zustellung, ob du die Forderung anerkennst und ob es andere Pfändungen gibt (§ 840 ZPO). OpenBuch zeigt die Frist, bis du den Tag der Erklärung einträgst.

## Wie OpenBuch rechnet

1. **Unpfändbares** bleibt mit seinem Bruttobetrag außen vor: die Hälfte der Überstunden, Urlaubsgeld, Jubiläumsgeld, Weihnachtsgeld bis zur Hälfte des Freibetrags und steuerfreie Zuschläge für Nacht, Sonntag und Feiertag (§ 850a ZPO). Bei Unterhalt ist davon nur die Hälfte geschützt.
2. **Netto:** Steuern und Beiträge werden nur auf den übrigen Lohn gerechnet (Bundesarbeitsgericht, Urteil vom 17. April 2013, 10 AZR 59/12). Vermögenswirksame Leistungen und eigene Beiträge zur privaten Krankenversicherung gehen ab. Ein Sachbezug wie der Dienstwagen zählt mit (§ 850e Nr. 3 ZPO).
3. **Tabelle:** Vom Netto, auf 10 € abgerundet, ist über dem Freibetrag ein fester Teil pfändbar (§ 850c ZPO). Die Freibeträge ändern sich jedes Jahr zum 1. Juli.
4. **Reihenfolge:** Der erste Gläubiger bekommt seinen Betrag, der nächste, was seine eigene Rechnung darüber hinaus lässt. Unterhalt nimmt zuerst das Mehr, das nur er erreicht (§ 850e Nr. 4 ZPO).

Bei 2.500,00 € Netto ohne Unterhaltspflicht sind im Oktober 2026 638,82 € pfändbar. Jede Abrechnung nennt das maßgebende Netto und die Restforderung.

Hat die Person einen [Vorschuss](lohn-bezuege.md) offen, geht die Pfändung vor; der Vorschuss wird mit dem Rest verrechnet.

## Was OpenBuch nicht rechnet

- eine Abfindung nach § 850i ZPO: Hier legt das Gericht auf Antrag fest, was der Person bleibt. Trag für den Monat den festen Betrag ein,
- mehrere Einkommen, die das Gericht zusammenrechnet (§ 850e Nr. 2 ZPO), und Lohn, der auf ein Pfändungsschutzkonto geht; auch dafür ist der feste Betrag da,
- die Erklärung an den Gläubiger selbst.

Ob ein Bezug pfändbar ist, den du als eigene Lohnart angelegt hast, prüfst du selbst: Eigene Lohnarten zählen voll mit.

Die Buchung ist ein Abzug vom Netto auf „Verbindlichkeiten für Einbehaltungen von Arbeitnehmern“ (SKR03 1748, SKR04 3725). Die Zahlung ordnest du im [Bankabgleich](bank-abgleich.md) als **Einbehalte vom Lohn an Dritte** zu.
