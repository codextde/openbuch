---
title: "Lohnabrechnung korrigieren und rückwirkend neu rechnen"
description: >-
  Einen festgeschriebenen Monat korrigieren: Unterschied vorher sehen, mit dem nächsten Lohn verrechnen,
  betroffene Meldungen kennen und mehrere Monate zusammen neu rechnen.
---

# Lohn korrigieren

Eine festgeschriebene Abrechnung ändert sich nie. Eine Korrektur storniert sie, legt eine neue für denselben Monat daneben und hält beide fest: mit Grund, Unterschied und Tag. Vorher zeigt OpenBuch alt, neu und Unterschied Zeile für Zeile.

## Einen Monat korrigieren

1. Öffne unter **Lohn** den Monat und wähle an der Abrechnung **Korrigieren**.
2. Geänderte Stammdaten und Abwesenheiten sind schon eingerechnet. Was nur diesen Monat betrifft, trägst du hier nach: einen vergessenen Bezug, einen, der nicht hätte zählen dürfen, oder ein anderes Entgelt. Im Dezember entscheidest du hier auch neu über den [Jahresausgleich](lohn-jahresausgleich.md#zurücknehmen).
3. Prüf **Alt und neu** und **Was sich dadurch ändert**. Bis hierhin ist nichts gespeichert.
4. Nenn den Grund, wähl, wie der Unterschied ausgeglichen wird, und schreib die Korrektur fest.

**Stornieren** gibt es weiter, wenn du den Monat selbst Schritt für Schritt neu rechnen willst. Der Unterschied wird dabei nicht verrechnet; zu überweisen bleibt im Monat, was noch fehlt.

## Wie der Unterschied ausgeglichen wird

| Weg | Was geschieht |
| --- | --- |
| Mit dem nächsten Lohn verrechnen | Die nächste Abrechnung bekommt eine Zeile „Korrektur aus März 2026“. Reicht der Lohn bei einer Überzahlung nicht, folgt der Rest im Monat danach. Im alten Monat bleibt der alte Betrag zu zahlen, falls er noch offen ist. |
| Getrennt | Eine Nachzahlung steht im alten Monat und unter [**Überweisungen**](ueberweisungen.md). Eine Rückzahlung klärst du mit der Person; der Betrag bleibt bis zum Eingang auf dem Konto für Lohn und Gehalt. |

### Was noch zu zahlen ist

OpenBuch rechnet je Person und Monat: die Auszahlung der gültigen Abrechnung, ohne was ein anderer Lohn verrechnet, minus alles, was zu diesem Monat schon hinausging. Dabei zählt auch, was zur stornierten Abrechnung bezahlt ist:

- SEPA-Dateien und Aufträge an die Bank, die du nicht als nicht ausgeführt vermerkt hast,
- Lohn aus der Kasse,
- als überwiesen vermerkte Löhne,
- Abbuchungen, die im Bankabgleich dem Lohn zugeordnet sind.

Die Seite Lohn, **Überweisungen**, Datei, Auftrag und Kasse nennen deshalb denselben Betrag. Eine Abbuchung ohne Referenz nennt den Monat nicht. OpenBuch gibt sie dem Monat, dessen Betrag genau passt, sonst dem mit dem nächsten Zahltag.

Kennt OpenBuch zum alten Betrag keine Zahlung, fragt die Korrektur: **Schon bezahlt** oder **Noch nicht bezahlt**? Mit „Schon bezahlt“ steht der alte Lohn als überwiesen da, und zu zahlen bleibt nur der Unterschied. Den Vermerk nimmst du unter [**Überweisungen**](ueberweisungen.md) zurück, unter der Liste.

Solange noch nichts verrechnet ist, stellst du den Weg unter **Lohn › Korrekturen** um. Nach dem Austritt gibt es nur den getrennten Weg.

Zieht eine Verrechnung den Lohn unter den pfändungsfreien Betrag, steht das an der Abrechnung: Mit einer Überzahlung darf die Firma nur gegen den pfändbaren Teil aufrechnen (§ 394 BGB, § 850c ZPO). OpenBuch rechnet dabei ohne Unterhaltspflichten; mit Unterhaltspflichten bleibt mehr unpfändbar.

## Wohin Steuer und Beiträge gehören

- **Lohnsteuer:** in den korrigierten Monat (§ 41c EStG). Ist seine [Anmeldung](lohn-steueranmeldung.md) schon abgegeben, zeigt OpenBuch die Berichtigung an.
- **Beiträge:** in den Monat, für den der Lohn ist. Das [SV-Meldeportal](lohn-sv.md) zeigt den geänderten Beitragsnachweis und, wenn sich das beitragspflichtige Entgelt ändert, die Meldungen.
- **Buchung:** Gegenbuchung und neue Buchung stehen am letzten Tag des korrigierten Monats. Ist das Jahr in der Buchhaltung abgeschlossen, geht die Korrektur nicht.

Hat die Firma vergessen, den Anteil der Person zur Sozialversicherung abzuziehen, darf sie das nur bei den drei nächsten Lohnzahlungen nachholen, danach nur ohne eigenes Verschulden (§ 28g Satz 3 SGB IV). OpenBuch weist darauf hin.

### Nach Jahresende

Die Lohnsteuer eines vergangenen Jahres ändert OpenBuch nicht; nur die Erstattung aus dem [Jahresausgleich](lohn-jahresausgleich.md#zurücknehmen) geht noch bis Ende Februar. Ist die [Lohnsteuerbescheinigung](lohn-bescheinigung.md) übermittelt, bleiben Lohnsteuer und steuerpflichtiger Lohn, wie sie dort stehen (§ 41c Abs. 3 EStG). Stattdessen:

- **Nachzahlung für ein altes Jahr:** im laufenden Monat als [Bezug](lohn-bezuege.md) eintragen; sie ist dann im Jahr der Zahlung zu versteuern.
- **Zu wenig Lohnsteuer einbehalten:** dem Finanzamt anzeigen (§ 41c Abs. 4 EStG).
- **Zu viel einbehalten:** Die Person holt sie sich mit der Einkommensteuererklärung, oder du machst den [Jahresausgleich](lohn-jahresausgleich.md) mit dem Dezember.

Korrekturen, die weder Lohnsteuer noch steuerpflichtigen Lohn ändern, gehen auch danach, etwa bei falschen Beiträgen. Die Vorschau erinnert dich dann an die Bescheinigung: Stehen dort falsche Beiträge, übermittelst du sie korrigiert (R 41c.1 Abs. 7 LStR).

## Mehrere Monate neu rechnen

Kommt eine Steuerklasse, ein Beitragssatz oder eine Abwesenheit rückwirkend dazu, stehen die betroffenen Monate unter **Lohn › Korrekturen**, seit Januar des letzten Jahres. Zu jedem siehst du Ursache und Unterschied bei Lohnsteuer, Beiträgen und Auszahlung. Auch die Korrektur eines früheren Monats kann einen späteren ändern, weil Einmalzahlungen mit dem Stand des Jahres rechnen. Beim Festschreiben merkt sich OpenBuch, mit welchen Abwesenheiten gerechnet wurde und welches Entgelt du selbst eingetragen hast; dein Betrag bleibt in jeder Korrektur stehen.

Wähl die Monate aus und korrigiere sie zusammen, ältere zuerst. **So lassen** hält mit Grund fest, dass du nichts änderst; der Monat erscheint erst wieder, wenn sich der Unterschied noch einmal ändert.
