---
title: "One-Stop-Shop: Umsatzsteuer anderer EU-Länder"
description: >-
  Rechnungen mit dem Steuersatz im Land des Kunden, die Meldung je Quartal für das BZStOnline-Portal, Berichtigungen, Zahlung und Aufzeichnungen.
---

# One-Stop-Shop

Verkaufst du Ware oder Digitales an Privatkunden in anderen EU-Ländern, gilt ab [10.000 € im Jahr](rechnungen-eu-privatkunden.md) die Umsatzsteuer im Land des Kunden. OpenBuch schreibt die Rechnungen mit dem Satz dieses Landes und bereitet die Meldung an das Bundeszentralamt für Steuern (BZSt) vor. Übermitteln musst du sie selbst.

## Eintragen, ab wann sie gilt

Unter **Umsatzsteuer › One-Stop-Shop** trägst du den ersten Tag und den Grund ein:

| Auswahl | Wann |
| --- | --- |
| Steuer des Ziellands, Schwelle überschritten | Ab der Leistung, mit der du über 10.000 € kommst, und im ganzen Folgejahr; den Tag schlägt OpenBuch vor |
| Steuer des Ziellands, freiwillig | Du verzichtest auf die Schwelle; das bindet dich zwei Kalenderjahre ([§ 3a Abs. 5 Satz 4 und 5](https://www.gesetze-im-internet.de/ustg_1980/__3a.html), [§ 3c Abs. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__3c.html), für Leistungen ab 2027 § 3f UStG) |
| Wieder deutsche Umsatzsteuer | Zum 1. Januar, wenn du im Vorjahr unter der Schwelle geblieben bist |

Zur Schwelle zählen deine Rechnungen und die Verkäufe ohne Rechnung, netto und nach dem Tag der Leistung. Bei Verkäufen mit deutscher Umsatzsteuer muss dafür [das Land angegeben](umsatzsteuer.md#privatkunden-in-anderen-eu-ländern) sein.

### Anmeldung beim BZSt

Beim BZSt meldest du dich [selbst an](https://www.bzst.de/DE/Unternehmen/Umsatzsteuer/One-Stop-Shop_EU/one_stop_shop_eu_node.html), spätestens am 10. des Monats nach der ersten Leistung; OpenBuch nennt den Tag. Die Teilnahme gilt für alle EU-Länder gleich. Trag dann den ersten Tag der Teilnahme unter **Anmeldung beim BZSt** ein: Ab da ist für jedes Quartal eine Erklärung fällig, auch ohne Umsätze.

Für Leistungen ab dem 1. Januar 2027 entscheidet die Anmeldung auch über die Steuer: Solange du angemeldet bist, gilt für Ware und Digitales immer die Steuer des Ziellands, auch unter der Schwelle ([§ 3f Satz 4 UStG](https://www.recht.bund.de/bgbl/1/2026/408/VO.html), Art. 14 des Jahressteuergesetzes 2026). Wer nur wegen anderer Leistungen angemeldet ist, etwa für Arbeiten an Häusern im Ausland, schreibt Ware und Digitales ab dann mit den Sätzen der anderen Länder.

Zum Ende eines Quartals kannst du dich abmelden, beim BZSt spätestens 15 Tage vor dem neuen Quartal. Die Karte nennt den letzten Tag, etwa den 16. Dezember für den 1. Januar. Liegst du über der Schwelle oder bindet dich ein Verzicht, bleibt es auch ohne Anmeldung bei der Steuer des Ziellands; die erklärst du dann in jedem Land selbst.

### Rechnungen aus der Zeit dazwischen {#rechnungen-ersetzen}

Trägst du den Wechsel erst später ein, stehen Rechnungen ab dem ersten Tag noch mit deutscher Umsatzsteuer da. OpenBuch listet sie unter **Rechnungen sind zu ersetzen** auf, auch auf der Seite des Quartals. Storniere sie und erstelle die Ersatzrechnung mit der Steuer des Ziellands; Leistungstag und Positionen bleiben.

Eine zusätzliche Steuerschuld nach § 14c UStG entsteht durch die falsche deutsche Steuer bei Privatkunden nicht (BMF-Schreiben vom 27.02.2024, III C 2 - S 7282/19/10001 :002, Rn. 5 und 9). Die richtige Steuer schuldest du dem anderen Land aber ab dem ersten Tag.

### Angebote und Vorlagen

Passen offene Angebote oder wiederkehrende Rechnungen nicht mehr dazu, etwa nach dem Wechsel oder einem Umzug des Kunden, stehen sie auf der Seite unter **Land oder Einstellung geändert**. Eine Vorlage stellst du dort mit einem Klick um; ihre Preise bleiben.

## Rechnung schreiben

Wähle unter **Umsatzsteuer** eine der drei Behandlungen mit Steuer des Ziellands:

| Behandlung | Land | Schwelle |
| --- | --- | --- |
| Ware an Privatkunden | Wohin die Ware geht: Lieferanschrift, sonst Anschrift des Kunden | zählt mit |
| Digitale Leistung | Wo der Kunde wohnt | zählt mit |
| Andere Leistung an Privatkunden | Ort der Leistung, etwa Grundstück, Veranstaltung oder [Live-Angebot](rechnungen-eu-privatkunden.md#live-online) | gibt es nicht |

Das Land ist vorbelegt, die Positionen bieten nur seine Sätze an. Welcher ermäßigte Satz für deine Ware gilt, sagt das Recht des Landes; ohne Auswahl gilt der Regelsatz. PDF und E-Rechnung nennen Land, Satz und One-Stop-Shop. Dieselbe Auswahl gibt es in Angeboten und wiederkehrenden Rechnungen.

Festschreiben lehnt OpenBuch ab, wenn etwas nicht passt, mit Grund:

- der Kunde hat eine USt-IdNr., das Land liegt nicht in der EU oder ist Deutschland
- die Anschrift gehört zu einem [Gebiet außerhalb der EU-Umsatzsteuer](umsatzsteuer-sondergebiete.md), etwa den Kanaren
- den Satz gab es im Land am Tag der Leistung nicht
- am Tag der Leistung gilt bei dir noch die deutsche Umsatzsteuer

## Verkauf ohne Rechnung, etwa über Marktplatz oder Shop {#ohne-rechnung}

Mit dem One-Stop-Shop musst du für Ware an Privatkunden in anderen EU-Ländern keine Rechnung schreiben ([§ 14a Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14a.html)). Den Verkauf buchst du dann aus dem Konto von Amazon, eBay, Etsy, Shopify oder der Bank: **Direkt buchen › Kategorie › EU: Ware an Privatkunden mit Steuer des Ziellands**, dazu Land, Satz und Leistungsdatum. Eine Erstattung an den Kunden buchst du genauso, mit dem Leistungsdatum des Verkaufs.

Mehrere Verkäufe in dasselbe Land markierst du in der Umsatzliste und buchst sie zusammen auf die Kategorie. Als Leistungsdatum gilt dann je Umsatz der Tag der Zahlung; hast du in einem anderen Quartal geliefert, buche ihn einzeln.

Bar kassiert, etwa auf einer Messe mit Versand ins Ausland: In der [Kasse](kasse-bareinnahme.md) wählst du unter **Bareinnahme ohne Rechnung** dieselben Behandlungen mit Land, Satz und Leistungsdatum.

Aus Abrechnungen von Amazon.se und Amazon.pl geht das nicht: Sie stehen zum Monatskurs im Konto, der One-Stop-Shop verlangt den Kurs der Europäischen Zentralbank vom letzten Tag des Quartals ([§ 16 Abs. 6 Satz 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html)). Schreib für diese Verkäufe eine Rechnung in Euro zu diesem Kurs.

Die Kategorien erscheinen, sobald unter One-Stop-Shop ein Tag oder die Anmeldung eingetragen ist. Digitales aus einem App-Store oder über einen Marktplatz gehört meist nicht hierher: Dort schuldet in der Regel der Betreiber die Umsatzsteuer ([§ 3 Abs. 11a UStG](https://www.gesetze-im-internet.de/ustg_1980/__3.html)).

Führt ein Verkauf mit deutscher Umsatzsteuer über die Schwelle oder gilt am Leistungstag schon die Steuer des Ziellands, bucht OpenBuch ihn nicht und nennt den Grund. Gibst du das Land erst nachträglich an, bleibt die Buchung stehen; der Abschnitt auf der Seite **Umsatzsteuer** sagt dann, was neu zu buchen ist.

## Meldung je Quartal

Jedes Quartal mit Anmeldung hat eine Seite, auch ohne Umsätze: Dann gibst du eine Nullmeldung ab. Es zählt der Tag der Leistung, nicht Rechnung oder Zahlung.

1. Nach dem Ende des Quartals die Zeilen und Hinweise prüfen.
2. Die Datei herunterladen und im [BZStOnline-Portal](https://www.elster.de/bportal/start) in das Formular „Steuererklärung für die OSS EU-Regelung“ importieren oder die Zeilen abschreiben. Die Datei hat das [Format 2.0 des Portals](https://www.elster.de/bportal/helpGlobal?themaGlobal=osseust_import).
3. Prüfen und absenden, dann den Betrag mit dem Kassenzeichen aus dem Portal überweisen.
4. Unter **Abgegeben am** vermerken. Ab dann bleiben die Zeilen, wie du sie erklärt hast.

Erklärung und Zahlung müssen am letzten Tag des Folgemonats da sein, auch am Wochenende ([§ 18j Abs. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__18j.html)). Die Frist steht unter [Fristen](fristen.md).

**PDF** und **CSV** sind die lesbare Fassung mit den Belegen dahinter.

### Berichtigungen

Storno, Korrektur, Skonto oder eine nachgetragene Rechnung zu einem schon abgegebenen Quartal kommen als eigene Zeile in die nächste Erklärung, mit der bisherigen und der richtigen Steuer des Landes. Das geht drei Jahre nach der Frist. Ein Guthaben erstattet das Land selbst; es mindert die Zahlung für andere Länder nicht.

Nach dem Ende der Teilnahme, sobald das letzte Quartal abgegeben ist, gibt es keine nächste Erklärung mehr: Berichtigungen erklärst du dann direkt im anderen Land. OpenBuch zeigt sie unter **Direkt im Land berichtigen**.

Einen irrtümlichen Vermerk nimmst du zurück, solange kein späteres Quartal abgegeben ist.

### Rundung

Das Portal rechnet je Zeile Netto mal Satz und lässt höchstens 5 € Unterschied zu. Bei vielen kleinen Rechnungen reicht das nicht. OpenBuch passt dann das Netto der Zeile an, nie zu wenig Steuer, und ein Hinweis nennt den Betrag. Verkäufe ohne Rechnung teilt es je Zeile aus der Summe auf; die Cent-Unterschiede zur Buchung bleiben auf dem Steuerkonto stehen.

## Zahlung an das BZSt

Die Überweisung ordnest du in der [Bank](bank-steuern-darlehen.md) als Steuerzahlung **Umsatzsteuer anderer EU-Länder (One-Stop-Shop)** zu, mit dem Jahr der Leistung. Die Seite One-Stop-Shop zeigt je Jahr, was erklärt und gezahlt ist.

## Buchung und deutsche Steuer

| | SKR03 | SKR04 |
| --- | --- | --- |
| Erlös Ware | 8320 | 4320 |
| Erlös digitale Leistung | 8331 | 4331 |
| Erlös andere Leistung | 8339 | 4339 |
| Steuer Ware, digital, andere | 1767, 1728, 1768 | 3817, 3798, 3818 |
| Zahlung an das BZSt | 1729 | 3799 |

- **Voranmeldung:** nur das Netto, in Kz 45 (übrige nicht steuerbare Umsätze), auch bei Ist-Versteuerung mit der Rechnung; ohne Rechnung im Zeitraum der Leistung, wie in der Erklärung zum One-Stop-Shop.
- **Umsatzsteuererklärung:** ebenso, nur die Umsätze mit Verzicht auf die Schwelle stehen bis 10.000 € in [Kz 214](jahreserklaerung-umsatzsteuer.md).
- **Ist-Versteuerung:** Die Steuer des Ziellands schuldest du immer mit der Leistung; § 20 UStG gilt für sie nicht.
- **EÜR:** Die Einnahme zählt samt Steuer in Zeile 16, die Zahlung an das BZSt ist Betriebsausgabe.
- **DATEV:** Der Buchungsstapel nennt Land und Satz in den Feldern „EU-Mitgliedstaat“ und „EU-Steuersatz (Bestimmung)“.

## Aufzeichnungen

Zu jedem Umsatz musst du zehn Jahre lang Angaben aufbewahren und auf Anfrage elektronisch vorlegen ([§ 22 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__22.html), Art. 63c der Durchführungsverordnung (EU) Nr. 282/2011). Die Seite One-Stop-Shop gibt sie je Jahr als CSV aus.

## Grenzen

- Nur die EU-Regelung mit Versand aus Deutschland. Lager oder Betriebsstätten in anderen EU-Ländern, die Einfuhrregelung (IOSS) und die Regelung für Unternehmen außerhalb der EU fehlen.
- Nur Euro: Der Kurs gilt erst am Ende des Quartals (§ 16 Abs. 6 Satz 4 UStG), und OpenBuch ruft ihn nicht ab.
- Keine Abschlags- und Schlussrechnungen und keine Kleinunternehmer.
- Nullsätze einzelner Länder, etwa für Bücher in Irland, und Sondersätze auf Korsika stehen nicht zur Auswahl. Madeira und die Azoren erkennt OpenBuch an der Postleitzahl. Ware nach Nordirland geht nicht.
- Rechnungen aus der Zeit vor dem Umzug fehlen in der Meldung. Trägst du sie im Portal nach, weicht die Erklärung vom Stand in OpenBuch ab.
- Land und Steuersatz liest OpenBuch nicht aus den Abrechnungen der Marktplätze; du wählst sie je Verkauf.
- Die Steuersätze kommen aus der [Taxes in Europe Database](https://ec.europa.eu/taxation_customs/tedb/) der EU-Kommission, Stand 29.12.2026.

Mit der Steuerberatung abstimmen:

- Zahlung vor der Leistung über das Quartalsende hinweg und Forderungsausfälle: OpenBuch nimmt immer das Quartal der Leistung.
- Bindung ab 2027: § 3f Satz 3 UStG bindet die Erklärung zum Verzicht zwei Kalenderjahre. Ob das auch gilt, wenn du nur angemeldet warst, sagt das Gesetz nicht; OpenBuch rechnet die zwei Jahre nur bei einem eingetragenen Verzicht.
