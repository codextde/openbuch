---
title: "Gewinnverteilung der Gesellschafter"
description: "Ergebnis nach Gesetz oder Vertrag verteilen: Zinsen auf das Kapital, feste Beträge, Rest nach Anteil. Verteilung buchen, neu buchen und zurücknehmen."
---

# Gewinnverteilung der Gesellschafter

Unter **Buchhaltung › Gesellschafter › Gewinnverteilung** verteilst du Gewinn oder Verlust eines Bilanzjahres. Die Seite zeigt schon im laufenden Jahr eine Vorschau. Mit EÜR gelten dieselben Regeln für die [Feststellung](gbr-kapitalkonten.md), gebucht wird dort nichts.

## Nach dem Gesetz

Ohne Vertrag verteilt OpenBuch in dieser Folge ([§ 709 Abs. 3 BGB](https://www.gesetze-im-internet.de/bgb/__709.html), [§ 120 Abs. 1 HGB](https://www.gesetze-im-internet.de/hgb/__120.html)):

1. nach den eingetragenen Anteilen,
2. sonst nach dem Verhältnis der vereinbarten Einlagen; wer neben den anderen keine vereinbart hat, bekommt 0,
3. sonst nach Köpfen.

Das gilt seit dem 1. Januar 2024. Für frühere Jahre einer OHG oder KG sah das Gesetz zuerst 4 % auf den Kapitalanteil vor. Trag sie dann als Zinsen ein.

## Nach dem Vertrag

Mit **Verteilung ändern** trägst du ein, was der Gesellschaftsvertrag sagt:

- **Anteile am Ergebnis** als ganze Zahlen, etwa 60 und 40. Eine Komplementär-GmbH ohne Beteiligung bekommt 0.
- **Zinsen auf das Kapital** zu Beginn des Jahres, auf das eingezahlte feste Kapital oder den ganzen Kapitalanteil. Einlagen im Lauf des Jahres verzinst OpenBuch nicht. Sieht der Vertrag das vor, trag den Betrag als festen Betrag ein.
- **Feste Beträge vorweg**, etwa die Haftungsvergütung der Komplementärin oder eine Tätigkeitsvergütung.
- ob Zinsen und feste Beträge auch dann gelten, wenn der Gewinn nicht reicht. Sonst werden sie gekürzt, zuerst die festen Beträge.
- auf welches Konto Gewinne gehen: auf den Kapitalanteil, wie es das Gesetz vorsieht, oder auf das Darlehens- oder Verrechnungskonto. Entnimmt ein Kommanditist seine Gewinne laufend, passt das Verrechnungskonto, denn dort stehen auch seine Entnahmen.

Der Rest geht nach Anteil. Die Summe ist immer genau das Ergebnis. Die Angaben gelten ab dem Jahr weiter, bis du sie in einem späteren änderst. Kommt ein Gesellschafter dazu oder scheidet einer mit Anteil aus, gelten die alten Anteile nicht weiter: Trag für das erste Jahr mit den neuen Personen neue ein. Vorher lässt sich dessen Ergebnis nicht verteilen. Tritt jemand im Lauf eines Jahres ein oder aus, trag die Anteile so ein, wie ihr sie für dieses Jahr vereinbart habt.

Eine Vergütung, die schon als Aufwand gebucht ist, gehört nicht hierher, sonst zählte sie doppelt. Mehr dazu unter [Steuern der Gesellschafter](personengesellschaft-steuern.md#vergütungen-an-gesellschafter).

## Verluste

Verluste eines Kommanditisten stehen auf seinem Verlustausgleichskonto. Spätere Gewinne füllen es zuerst wieder auf, erst danach kann er Gewinn verlangen ([§ 169 Abs. 1 HGB](https://www.gesetze-im-internet.de/hgb/__169.html)). Bei persönlich Haftenden mindert ein Verlust den Kapitalanteil, auf Wunsch geht er auf ein eigenes Konto.

## Buchen

**Verteilung buchen** geht ab dem letzten Tag des Wirtschaftsjahres. Frühere Jahre kommen zuerst, denn ihre Verluste bestimmen, auf welches Konto ein späterer Gewinn geht. OpenBuch bucht an diesem Tag je Gesellschafter eine Buchung von den Konten der Ergebnisverwendung (Klasse 96 und 97) auf „Anteil für Konto …“. Ändert sich danach noch etwas am Ergebnis, an den Anteilen oder an den Konten, meldet das die Seite, und **Neu buchen** ersetzt die alte Verteilung. **Zurücknehmen** storniert sie.

Ohne gebuchte, passende Verteilung lässt sich das Jahr nicht [abschließen](gmbh-abschluss.md).
