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

### Welche Monate neu zu rechnen sind

**Lohn › Korrekturen** nennt festgeschriebene Monate, die heute anders herauskämen, mit Grund und Unterschied:

- geänderte Stammdaten, Fehlzeiten oder ein früherer korrigierter Monat,
- ein vorläufiger Jahreswert ist jetzt endgültig,
- die Steuer auf eine Zahlung [nach dem Austritt](lohn-abrechnung.md#nach-dem-austritt) ist ohne den Lohn bei anderen gerechnet, wie in älteren Versionen,
- ein [Jahresausgleich](lohn-jahresausgleich.md#wann-es-keinen-gibt) im Dezember war nicht erlaubt.

Kommt die Angabe zum Lohn bei anderen erst nach dem Festschreiben, bleibt der Monat, wie er ist: Ohne Angabe war hochzurechnen (R 39b.6 Abs. 3 Satz 3 LStR). War eine Angabe falsch, storniere den Monat und rechne ihn neu.

Nicht in der Liste steht der Lohn Entsandter, der noch auf dem Konto für steuerfreie Zuwendungen liegt: Den [buchst du um](lohn-buchung.md#buchung).

Nichts davon ändert OpenBuch von selbst: Du korrigierst den Monat oder lässt ihn mit einem Grund, wie er ist.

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

Die Seite Lohn, **Überweisungen**, Datei, Auftrag und Kasse nennen deshalb denselben Betrag. Nennt eine Abbuchung die Referenz einer Überweisung aus OpenBuch, zählt sie zu diesem Lohn. Ohne Referenz entscheiden Konto und Betrag: zuerst ein Abschlag oder eine Überweisung über diesen Betrag, dann der Monat, bei dem genau so viel offen ist, sonst der mit dem nächsten Zahltag.

Passt eine zugeordnete Lohnzahlung zu niemandem sicher, etwa weil die Bank kein Konto nennt und zwei Personen gleich viel bekommen, steht das bei jedem Lohn, der es gewesen sein kann. Er geht dann nur hinaus, wenn du bestätigst.

### Wenn eine Überweisung zurückkommt

Ein Lohn, der zurückkommt, etwa weil das Konto erloschen ist, ist danach wieder zu überweisen. Ordne dazu die Rückgabe im [Bankabgleich](bank.md) zu:

- Ist die Abbuchung noch offen, [verrechne sie](bank-aufheben.md#gegenläufige-umsätze-verrechnen) mit der Rückgabe.
- Ist die Abbuchung schon als Lohn zugeordnet und nennt die Rückgabe die Referenz der Überweisung, ordne auch die Rückgabe als „Lohn/Gehalt an Mitarbeiter“ zu. Nennt sie keine, hebe die Zuordnung der Abbuchung auf und verrechne beide.

Die Überweisung steht dann unter [**Erzeugt**](ueberweisungen.md#was-die-bank-ausgeführt-hat) als **Zurückgekommen**.

Kennt OpenBuch zum alten Betrag keine Zahlung, fragt die Korrektur: **Schon bezahlt** oder **Noch nicht bezahlt**? Mit „Schon bezahlt“ steht der alte Lohn als überwiesen da, und zu zahlen bleibt nur der Unterschied. Den Vermerk nimmst du unter [**Überweisungen**](ueberweisungen.md) zurück, unter der Liste.

Solange vom Unterschied noch nichts verrechnet, bezahlt oder zurückgezahlt ist, stellst du den Weg unter **Lohn › Korrekturen** um.

### Nach dem Austritt

Nach dem letzten Lohn verrechnet niemand mehr etwas. Ist von einer Korrektur dann noch etwas offen, steht das unter **Lohn › Korrekturen** und an der Person. **Getrennt ausgleichen** überweist den Rest oder lässt ihn zurückzahlen; was schon verrechnet ist, bleibt verrechnet.

Zieht eine Verrechnung den Lohn unter den pfändungsfreien Betrag, steht das an der Abrechnung: Mit einer Überzahlung darf die Firma nur gegen den pfändbaren Teil aufrechnen (§ 394 BGB, § 850c ZPO). OpenBuch rechnet dabei ohne Unterhaltspflichten; mit Unterhaltspflichten bleibt mehr unpfändbar.

## Wohin Steuer und Beiträge gehören

- **Lohnsteuer:** in den korrigierten Monat (§ 41c EStG). Ist seine [Anmeldung](lohn-steueranmeldung.md) schon abgegeben, zeigt OpenBuch die Berichtigung an.
- **Beiträge:** in den Monat, für den der Lohn ist. Das [SV-Meldeportal](lohn-sv.md) zeigt den geänderten Beitragsnachweis und, wenn sich das beitragspflichtige Entgelt ändert, die Meldungen.
- **Umsatzsteuer:** Ändert sich der Wert eines [Dienstwagens oder Fahrrads](lohn-dienstwagen.md), ändert sich auch die Voranmeldung des korrigierten Monats. Ist sie schon abgegeben, gib eine berichtigte ab.
- **Betriebsrente, vermögenswirksame Leistungen, Versorgungswerk und Pfändung:** je Empfänger der Unterschied. Was schon zu viel überwiesen ist, bleibt als [Guthaben](lohn-buchung.md#zahlungen-an-dritte) stehen.
- **Buchung:** Gegenbuchung und neue Buchung stehen am letzten Tag des korrigierten Monats. Ist das Jahr in der Buchhaltung abgeschlossen, geht die Korrektur nicht.

Hat die Firma vergessen, den Anteil der Person zur Sozialversicherung abzuziehen, darf sie das nur bei den drei nächsten Lohnzahlungen nachholen, danach nur ohne eigenes Verschulden (§ 28g Satz 3 SGB IV). OpenBuch weist darauf hin.

### Nach Jahresende

Die Lohnsteuer eines vergangenen Jahres ändert OpenBuch nicht; nur die Erstattung aus dem [Jahresausgleich](lohn-jahresausgleich.md#zurücknehmen) geht noch bis Ende Februar. Ist die [Lohnsteuerbescheinigung](lohn-bescheinigung.md) übermittelt, bleiben Lohnsteuer und steuerpflichtiger Lohn, wie sie dort stehen (§ 41c Abs. 3 EStG). Stattdessen:

- **Nachzahlung für ein altes Jahr:** im laufenden Monat als [Bezug](lohn-bezuege.md) eintragen; sie ist dann im Jahr der Zahlung zu versteuern.
- **Zu wenig Lohnsteuer einbehalten:** dem Finanzamt anzeigen (§ 41c Abs. 4 EStG).
- **Zu viel einbehalten:** Die Person holt sie sich mit der Einkommensteuererklärung, oder du machst den [Jahresausgleich](lohn-jahresausgleich.md) mit dem Dezember.

Korrekturen, die weder Lohnsteuer noch steuerpflichtigen Lohn ändern, gehen auch danach, etwa bei falschen Beiträgen. Die Vorschau erinnert dich dann an die Bescheinigung: Stehen dort falsche Beiträge, übermittelst du sie korrigiert (R 41c.1 Abs. 7 LStR).

## Mehrere Monate neu rechnen

Kommt eine Steuerklasse, ein Beitragssatz oder eine Abwesenheit rückwirkend dazu, stehen die betroffenen Monate unter **Lohn › Korrekturen**, seit Januar des letzten Jahres. Zu jedem siehst du Ursache und Unterschied bei Lohnsteuer, Beiträgen und Auszahlung. Auch die Korrektur eines früheren Monats kann einen späteren ändern, weil Einmalzahlungen mit dem Stand des Jahres rechnen und ein Vorschuss danach anders getilgt ist. Beim Festschreiben merkt sich OpenBuch, mit welchen Abwesenheiten gerechnet wurde und welches Entgelt du selbst eingetragen hast; dein Betrag bleibt in jeder Korrektur stehen.

Für Monate, die vor dieser Funktion festgeschrieben sind, liest OpenBuch die Abwesenheiten von damals aus dem Protokoll. Ob ein Entgelt von Hand eingetragen war, steht dort nicht. Passt es nicht zum Gehalt mit diesen Abwesenheiten, fragt die Korrektur danach; zusammen mit anderen Monaten lässt sich ein solcher Monat nicht korrigieren.

Wähl die Monate aus und korrigiere sie zusammen, ältere zuerst. **So lassen** hält mit Grund fest, dass du nichts änderst; der Monat erscheint erst wieder, wenn sich der Unterschied noch einmal ändert.
