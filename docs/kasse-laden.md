---
title: "Kasse im Laden: Tageseinnahme, Karten, Differenz"
description: >-
  Z-Bon in einem Schritt eintragen, Kartenzahlungen bis zur Auszahlung verfolgen, Ausgaben ohne Beleg buchen, die Kasse
  eröffnen und eine Zeile ändern.
---

# Kasse im Laden

Die Grundlagen stehen unter [Kassenbuch](kasse.md). Diese Seite beschreibt, was OpenBuch für Läden, Cafés und Restaurants dazutut. Die Einzelverkäufe zeichnet eine Kasse mit TSE auf: die [Ladenkasse](ladenkasse-einrichten.md) von OpenBuch, die ihre Abschlüsse selbst bucht, oder deine Registrierkasse. Deren Abschlüsse trägst du hier ein oder [liest sie aus einer Datei ein](kasse-registrierkasse.md).

## Kasse eröffnen

Führst du die Kasse schon länger, trägst du mit **Kasse eröffnen …** das gezählte Bargeld am Anfang des ersten Tages ein. Gebucht wird Kasse an Saldenvorträge (SKR03 1000 an 9000, SKR04 1600 an 9000), denn das Geld gehörte schon zum Betrieb. Beginnst du leer und legst Wechselgeld hinein, ist das eine Einlage. Den Knopf gibt es nur, solange noch nichts im Kassenbuch steht. In GmbH und UG kommt der Bestand aus der Eröffnungsbilanz.

## Tageseinnahme eintragen

**Tageseinnahme eintragen** auf der Seite **Kasse** nimmt die Summen vom Z-Bon in einem Schritt:

| Feld | Zeile im Kassenbuch | Buchung SKR03 (SKR04) |
| --- | --- | --- |
| Umsatz je Steuersatz, bar und Karte zusammen | je Satz eine Einnahme | 1000 Kasse (1600) an Erlöse und Umsatzsteuer |
| Kartenzahlungen je Anbieter | je Anbieter ein Ausgang | 1360 Geldtransit (1460) an 1000 (1600) |
| Trinkgeld für Angestellte auf Karte | Eingang, bei Auszahlung in bar auch Ausgang | 1000 (1600) an 1590 durchlaufende Posten (1370) |
| Privat entnommen | Entnahme | 1800 Privatentnahmen (2100) an 1000 (1600) |
| Zur Bank gebracht | Einzahlung | 1360 Geldtransit (1460) an 1000 (1600) |

- **Karten im Kassenbuch:** Die Kartenumsätze gehen einzeln gekennzeichnet gleich wieder hinaus. So bleibt der Bestand jederzeit zählbar ([GoBD](https://www.lfst.bayern.de/fileadmin/RESSOURCEN/INFORMATIONEN/Steuerinfos/Weitere_Themen/Aussenpruefung/2019-11-28-GoBD-1.pdf), Rz. 55).
- **Trinkgeld:** Was Angestellte bekommen, ist weder Einnahme noch Entgelt (§ 3 Nr. 51 EStG, Abschnitt 10.1 Abs. 5 UStAE). Dein eigenes gehört zum Umsatz und wird wie die Leistung besteuert. Bleibt es am Tag in der Kasse, zahlst du es später unter **Eintragen** mit der Art **Trinkgeld auszahlen** aus, höchstens was offen ist.
- **Z-Nummer und Kasse:** OpenBuch schlägt die nächste Nummer vor und nennt fehlende. Bei mehreren Kassen zählt jede für sich. Jede Nummer geht nur einmal. Neben einer echten [Ladenkasse](ladenkasse-verkaufen.md) in Betrieb ist beides Pflicht, denn dann nimmt OpenBuch nur den Abschluss einer anderen Kasse.
- **Gezählt:** Trägst du das gezählte Geld ein, siehst du gleich die Differenz. Trägst du einen Tag nach, vergleicht OpenBuch mit dem Bestand am Ende jenes Tages.
- **Ohne Umsatz:** Druckt die Kasse an einem Ruhetag einen Z-Bon, trage seine Nummer mit **0** als Umsatz ein, sonst gilt sie als Lücke. Eine Zeile im Kassenbuch entsteht nicht; **Aufheben** kannst du ihn auf derselben Seite.
- **Z-Bon als Datei** hängt an der ersten Zeile des Tages und liegt mit im Jahresarchiv.
- **Stornieren** hebt immer den ganzen Tag auf, mit heutigem Datum oder, solange der Zeitraum nicht gemeldet ist, an seinem Tag. Die Z-Nummer ist danach wieder frei.

Jede Zeile hat eine eigene Nummer, weil Voranmeldung und EÜR den Steuersatz an der Zeile lesen.

## Kartenzahlungen und ihre Auszahlung

Unter **Kartenzahlungen, noch nicht ausgezahlt** steht je Anbieter, was noch fehlt. Nach zwei Wochen meldet es auch die Übersicht. Kommt das Geld auf dem Konto an, erkennt der [Bankabgleich](bank-abgleich.md) die Auszahlung am Namen des Anbieters und an den Tagen, die zusammen den Betrag ergeben. **Kartenzahlungen zuordnen** bucht sie gegen Geldtransit und den Abzug als Gebühr ohne Vorsteuer. Weist die Abrechnung des Anbieters Umsatzsteuer aus oder nennt sie § 13b, lade sie als Beleg hoch und teile den Umsatz auf.

Der Umsatz zählt am Tag des Verkaufs. Liegt der Jahreswechsel zwischen Kartenzahlung und Auszahlung und machst du eine EÜR, kläre mit der Steuerberatung, in welches Jahr die Einnahme gehört.

## Ausgabe ohne Beleg

Unter **Eintragen** mit der Art **Ausgabe ohne Beleg** schreibt OpenBuch einen Eigenbeleg: an wen, wofür, warum es keinen Beleg gibt. Du kannst ihn auf mehrere Kategorien aufteilen; im Kassenbuch bleibt es eine Zeile. Vorsteuer gibt es daraus nie, dafür brauchst du die Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Hast du einen Kassenbon, lade ihn unter **Belege** hoch und wähle **Bar aus der Kasse**.

## Beleg auf Rechnung bar bezahlen

Mit der Art **Beleg bar bezahlt** zahlst du einen schon gebuchten Beleg später aus der Kasse, ganz oder zum Teil. Dasselbe geht am Beleg über [**Zahlung erfassen**](belege-zahlung.md#später-bar-oder-privat-bezahlt).

## Geld an Kunden zurück

Die Art **Erstattung an einen Kunden** bucht die Auszahlung zu einer Stornorechnung oder einer Korrektur, wie über die Bank: Bei Ist-Versteuerung geht die Umsatzsteuer mit der Erstattung zurück. Ohne eine solche Rechnung zahlt OpenBuch nichts aus. Mit einer echten [Ladenkasse](ladenkasse-verkaufen.md#rechnung-bar-bezahlt-und-geld-bewegen) in Betrieb zahlst du dort aus.

## Differenz buchen

Zählst du die Kasse und es bleibt eine Differenz, steht über dem Formular **Differenz buchen …**, bis du etwas anderes einträgst. Suche zuerst die Ursache.

- **Fehlbetrag:** sonstiger Aufwand an Kasse, ohne Vorsteuer, mit Eigenbeleg.
- **Überschuss:** eine Bareinnahme mit der Umsatzsteuer, die du wählst. Meist fehlt im Kassenbuch ein Verkauf.

## Zeile ändern oder stornieren

Gebuchtes ändert auch OpenBuch nicht. **⋯ › Ändern …** storniert die falsche Zeile und trägt die richtige mit neuer Nummer ein, beides in einem Schritt und mit deinem Grund an der Gegenzeile. Die Gegenzeile bekommt das heutige Datum oder, solange der Zeitraum nicht gemeldet ist, den Tag der falschen Zeile. Bar bezahlte Belege und Rechnungen sowie Tageseinnahmen lassen sich nur stornieren.

## Suchen und filtern

Über der Liste suchst du nach Text, Betrag oder Nummer und filterst nach Richtung, Beleg und Art. Die Summe daneben gilt für das, was du siehst; PDF und CSV enthalten immer alle Zeilen des Zeitraums. **Storniertes zeigen** blendet stornierte Zeilen samt Gegenzeile aus oder ein.

## Obergrenze für Bargeld

Ab dem 10. Juli 2027 darfst du im Geschäft höchstens 10.000 € bar annehmen oder zahlen, auch nicht in Teilen mehr ([Art. 80 der Verordnung (EU) 2024/1624](https://eur-lex.europa.eu/legal-content/DE/TXT/?uri=CELEX:32024R1624)). OpenBuch weist bei höheren Beträgen darauf hin und sperrt nichts. Teilzahlungen auf denselben Beleg oder dieselbe Rechnung zählt es zusammen.

Zahlst du trotzdem mehr bar, mindert die Ausgabe den Gewinn nicht ([§ 4 Abs. 5 Satz 1 Nr. 14, § 52 Abs. 6 EStG](https://www.recht.bund.de/bgbl/1/2026/408/VO.html), BGBl. 2026 I Nr. 408). Dann steht am Beleg die Karte **Mehr als 10.000 € bar bezahlt**:

- **Als nicht abziehbar umbuchen …** bucht den bar gezahlten Teil der Ausgabe auf das Konto 4652 (SKR03) oder 6642 (SKR04), am Tag der Zahlung. Beleg, Kategorie und Zahlung bleiben, ebenso die Vorsteuer: § 15 Abs. 1a UStG nennt diesen Fall nicht.
- Was du überwiesen oder bis zum 9. Juli 2027 bar gezahlt hast, bleibt abziehbar.
- Jede Zahlung hat ihre eigene Umbuchung. Kommt noch eine Barzahlung dazu, steht der Knopf wieder da und bucht nur sie um.
- Stornierst du eine Zahlung, geht ihre Umbuchung am selben Tag zurück. Bleiben höchstens 10.000 € bar, gehen alle zurück, beim Storno des Belegs ebenso.
- **Umbuchung aufheben** nimmt alle Umbuchungen des Belegs an ihrem ursprünglichen Tag zurück, das Stornieren im Journal eine einzelne ebenso.
- Ist das Jahr abgeschlossen, geht beides nur am Beleg und mit dem heutigen Datum. OpenBuch sagt es vorher; ob du die Erklärung des früheren Jahres berichtigen musst, klärst du mit deiner Steuerberatung.
- Eine Maschine oder ein anderes Anlagegut bleibt eine Anlage. Ob die Abschreibung den Gewinn mindert, regelt das Gesetz nicht: Klär das mit deiner Steuerberatung.

> [!NOTE]
> Bilanzierst du, ist offen, welches Jahr zu korrigieren ist: das des Aufwands oder das der Zahlung. Das Gesetz stellt auf Barzahlungen „nach dem 9. Juli 2027“ ab und sagt dazu nichts. OpenBuch bucht im Jahr der Zahlung um. Liegt der Aufwand im Vorjahr, sprich das mit deiner Steuerberatung ab.
>
> Mehrere Belege, die zu einem Geschäft gehören, zählt OpenBuch nicht zusammen. Ob Teile vor und nach dem Stichtag zusammenzählen, ist offen; OpenBuch zählt nur die ab dem 10. Juli 2027. Privat Gezahltes bucht es nur um, wenn du bestätigst, dass auch das bar war.
