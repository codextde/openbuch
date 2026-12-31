---
title: "Lohnbuchungen: Lohn vom Steuer- oder Lohnbüro buchen"
description: >-
  Die Lohnabrechnung eines Lohnbüros monatlich buchen: Summen eintragen oder DATEV-Buchungsstapel und CSV
  einlesen, offene Zahlungen im Bankabgleich ausgleichen, Sachbezüge versteuern, stornieren und korrigieren.
---

# Lohnbuchungen

Rechnet ein Steuer- oder Lohnbüro den Lohn ab, bekommst du jeden Monat einen Buchungsbeleg oder ein Lohnjournal mit Summen. Unter **Personal › Lohn › Lohnbuchungen** buchst du sie mit **Lohn buchen**. Mitarbeiter legst du dafür nicht an, und OpenBuch rechnet nichts nach. Lohnsteuer-Anmeldung, Beitragsnachweise und Meldungen gibt das Büro ab.

Rechnet OpenBuch den Lohn selbst, gilt [Lohn](lohn.md). Beides geht nebeneinander, etwa Minijobs in OpenBuch und die übrigen Beschäftigten im Büro.

## Lohn buchen

1. **Monat und Zahltag** prüfen. Gebucht wird am letzten Tag des Monats. Der Zahltag folgt deinen letzten Läufen, sonst ist es der letzte Werktag des Monats.
2. **Kosten** eintragen: Gehälter, Löhne, Arbeitgeberanteil, pauschale Steuern, Zuschüsse.
3. **Zu zahlen und einbehalten** eintragen: Nettolöhne, Lohnsteuer, je Krankenkasse eine Zeile, dazu Einbehalte, Sachbezüge und Erstattungen.
4. Sind beide Seiten auf den Cent gleich, **Buchen**. Das Lohnjournal hängst du als PDF oder Bild an, auch später noch.

Ab dem zweiten Monat stehen die Zeilen und Beträge des letzten Monats schon da; **Beträge leeren** lässt nur die Zeilen stehen. Zeilen ohne Betrag bucht OpenBuch nicht. Ein Betrag mit Minus steht auf der anderen Seite, etwa die Korrektur eines Vormonats. Eine zweite Buchung im selben Monat, etwa eine Nachberechnung, bekommt eine **Bezeichnung**; sie ist nie Vorlage für den nächsten Monat.

OpenBuch fragt nach, bevor es bucht, wenn

- es für den Monat schon eine Lohnbuchung oder festgeschriebene Lohnabrechnungen gibt,
- auf dem Gehaltskonto im selben oder im folgenden Monat schon Lohn ohne Lohnbuchung steht,
- die Umsatzsteuer des Monats schon gemeldet ist und die Sachbezüge sie ändern,
- die Datei schon an einer anderen Lohnbuchung hängt.

In einen abgeschlossenen Zeitraum bucht es nie. Auch wer den Lohn eines Monats in OpenBuch abrechnet, sieht dort, dass es für ihn schon eine Lohnbuchung gibt.

## Datei einlesen

**Datei einlesen** füllt die Zeilen aus

- einem **DATEV-Buchungsstapel** (`EXTF_…csv`, SKR03 oder SKR04). Das Lohnverrechnungskonto (SKR03 1755, SKR04 3790) fällt weg, wenn es aufgeht. Enthält der Stapel mehrere Monate, wählst du einen; jeder wird eine eigene Buchung.
- einer **CSV** aus dem Lohnprogramm mit einer Zeile je Konto oder Lohnart. OpenBuch schlägt vor, welche Spalte Konto, Bezeichnung, Soll und Haben oder Betrag ist.

Summenzeilen einer CSV übernimmt OpenBuch nicht und nennt sie. Die üblichen Lohnkonten kennt es. Für jede andere Summe wählst du die Zeilenart oder **Nicht übernehmen**. Die Zuordnung gilt auch im nächsten Monat. Gebucht ist damit noch nichts: Du prüfst die Zeilen im Formular. Die Datei hängt danach an der Lohnbuchung.

PDF-Lohnjournale liest OpenBuch nicht aus.

## Zahlen und zuordnen

Jede Lohnbuchung zeigt, was noch zu zahlen ist und wann:

| Zahlung | Fällig | Buchen im Bankabgleich als |
| --- | --- | --- |
| Nettolöhne | am Zahltag | Lohn/Gehalt |
| Lohnsteuer, Soli, Kirchensteuer | 10. nach dem Anmeldungszeitraum (§ 41a Abs. 1 EStG) | Lohnsteuer-Anmeldung |
| Sozialversicherung | drittletzter Bankarbeitstag des Monats (§ 23 Abs. 1 SGB IV) | SV-Beiträge |
| Vermögensbildung, Einbehalte | nach Vereinbarung | Vermögensbildung, Einbehalte vom Lohn |

Bucht das Finanzamt oder eine Krankenkasse genau den Betrag der Lohnbuchung ab, schlägt der [Bankabgleich](bank.md) die Zuordnung vor, bei Nettolöhnen anhand von Verwendungszweck oder Betrag. Eine Zahlung mindert den Saldo des Kontos; als bezahlt gelten die ältesten Beträge zuerst. Eine Nachberechnung mit Minus mindert, was die Lohnbuchungen davor noch offen haben.

Einen **Vorschuss** buchst du im Bankabgleich als „Vorschuss an Mitarbeiter“ und verrechnest ihn mit der nächsten Lohnbuchung unter **Verrechneter Vorschuss**. Erstattet eine Krankenkasse Entgeltfortzahlung (U1, U2), steht der Ertrag in der Lohnbuchung; überweist sie das Geld, kommt „Noch offene Erstattung der Krankenkasse“ dazu, bis der Eingang zugeordnet ist.

Termine stehen auch unter [Fristen](fristen.md), Zahlungen und die nächsten Monate in der [Liquiditätsvorschau](liquiditaet-loehne.md). Die Vorschau schreibt den letzten regelmäßigen Lauf fort, bis drei Monate lang keiner mehr kommt.

## Sachbezüge

Firmenwagen, Waren und andere Sachbezüge stehen im Brutto und werden nicht ausgezahlt. Du trägst sie brutto ein, wie sie in der Abrechnung stehen; OpenBuch rechnet die Umsatzsteuer heraus und meldet sie in der Voranmeldung (Abschn. 1.8 Abs. 8 und Abschn. 15.23 Abs. 11 UStAE).

Für ein **Elektroauto** oder ein **Dienstrad** gilt bei der Lohnsteuer ein ermäßigter Wert, bei der Umsatzsteuer nicht (Abschn. 15.23 Abs. 11 Satz 2 Nr. 1 und Abschn. 15.24 Abs. 3 UStAE). Trag dann unter **Anderer Wert für die Umsatzsteuer** den Bruttowert vom vollen Listenpreis ein. Steht das Rad nicht in der Abrechnung, weil es steuerfrei ist, lass den Betrag leer und trag nur diesen Wert ein.

Als Kleinunternehmer nimmst du für Firmenwagen, Waren und ein Dienstrad **Firmenwagen, Waren und Nutzung (Kleinunternehmer)**. Sie tragen keine Umsatzsteuer, zählen aber zum Gesamtumsatz und damit zur Umsatzgrenze ([§ 19 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html)). Gutscheine und eine Unterkunft zählen nicht dazu und gehören unter **Sachbezüge ohne Umsatzsteuer**. Ob du Kleinunternehmer warst, richtet sich nach dem Monat der Abrechnung.

## Stornieren und korrigieren

Eine gebuchte Lohnbuchung lässt sich nicht ändern (§ 146 Abs. 4 AO). **Korrigieren** öffnet das Formular mit ihren Werten, storniert sie beim Buchen und bucht die neue an ihrer Stelle, beides am letzten Tag des Monats. **Stornieren** nimmt sie nur zurück. Zugeordnete Zahlungen bleiben und zählen auf die neue Buchung. Ist die Umsatzsteuer des Monats schon gemeldet und ändert sie sich, fragt OpenBuch vorher.

Ist das Jahr abgeschlossen, geht beides nicht mehr. Buche den Unterschied dann als neue Lohnbuchung in einem offenen Monat, mit einer Bezeichnung wie „Nachberechnung“ und mit Minus, was zu viel gebucht war.

## Ohne Lohnbuchung (nur EÜR)

In der EÜR zählt Lohn erst mit der Zahlung (§ 11 Abs. 2 EStG). Wer nur wenige Zahlungen hat und keine Übersicht je Monat braucht, bucht sie im Bankabgleich oder als Beleg mit der Kategorie **Löhne und Abgaben vom Lohnbüro (ohne Lohnbuchung)**. Das geht nicht mit Bilanz und nicht im Monat einer Lohnbuchung und dem danach, sonst zählte der Lohn doppelt. Sachbezüge erfasst dieser Weg nicht.

## Konten

Konten nach dem DATEV-Kontenrahmen 2026; die wichtigsten:

| Zeile | SKR03 | SKR04 |
| --- | --- | --- |
| Gehälter | 4120 | 6020 |
| Löhne | 4110 | 6010 |
| Minijobs | 4195 | 6035 |
| Gehalt beteiligter Geschäftsführer | 4124 | 6024 |
| Arbeitgeberanteil Sozialversicherung | 4130 | 6110 |
| Auszahlung an Beschäftigte | 1740 | 3720 |
| Lohn- und Kirchensteuer, Soli | 1741 | 3730 |
| Beiträge zur Sozialversicherung | 1742 | 3740 |
| Vermögensbildung | 1750 | 3770 |
| Sonstige Einbehalte | 1748 | 3725 |
| Firmenwagen (Sachbezug, 19 %) | 8611 | 4947 |
| Erstattung der Krankenkasse (U1, U2) | 2749 | 4972 |
| Kurzarbeitergeld, das die Agentur für Arbeit noch erstattet | 1544 | 1457 |

Das Konto jeder Zeile steht an der gebuchten Lohnbuchung. Kostenstellen gelten für Kosten, Sachbezüge und Erstattungen, nicht für Verbindlichkeiten.

## Grenzen

- OpenBuch prüft nicht, ob das Büro richtig gerechnet hat, nur ob die Buchung aufgeht.
- Nettolöhne stehen als Summe. Überweisungen je Person erzeugt OpenBuch daraus nicht; die Zahlungsdatei liefert das Lohnbüro.
- Ob du die Lohnsteuer monatlich, vierteljährlich oder jährlich anmeldest, schätzt OpenBuch aus der gebuchten Lohnsteuer samt Soli und Kirchensteuer. Stimmt das nicht, stellst du den [Anmeldungszeitraum](lohn-steueranmeldung.md#anmeldungszeitraum) ein.
