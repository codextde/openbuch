---
title: "E-Rechnungen und GiroCode auslesen"
description: >-
  Welche E-Rechnungen Haben liest (ZUGFeRD, XRechnung), wie du sie prüfst, eine Korrektur anforderst und den Beleg
  ersetzt, wann ab 2027 ein Hinweis erscheint und wie ein GiroCode hilft.
---

# E-Rechnungen und GiroCode

E-Rechnungen und [GiroCodes](#girocode-auf-dem-beleg) liest Haben selbst, auch ohne KI.

## E-Rechnungen

Haben liest diese Formate:

| Format | Erkennung | Quelle in der Liste |
| --- | --- | --- |
| ZUGFeRD 2.x / Factur-X | PDF mit eingebetteter XML-Datei | ZUGFeRD |
| ZUGFeRD 1.0 | PDF mit eingebetteter XML (`CrossIndustryDocument`) | ZUGFeRD |
| XRechnung als PDF-Anhang | PDF mit eingebetteter `xrechnung.xml` | ZUGFeRD |
| XRechnung CII | XML-Datei mit Wurzel `CrossIndustryInvoice` | XRechnung |
| XRechnung UBL | XML-Datei mit Wurzel `Invoice` oder `CreditNote` | XRechnung |

Übernommen werden:

- Lieferant und seine USt-IdNr., Rechnungsnummer, Rechnungsdatum, Leistungszeitraum, Fälligkeit und Währung,
- Bestellnummer (BT-13) und Lieferscheinnummer (BT-16), wenn die Rechnung sie nennt; sie stehen unten in den **Belegdaten**, nur zum Lesen,
- die Beträge je Steuersatz und der Gesamtbetrag als Gesamt laut Beleg; Gutschriften mit Minus,
- die Rechnungszeilen als Positionen mit Beschreibung, solange sie je Steuersatz zum Netto passen;
    - sonst bleibt es bei einer Position je Steuersatz, und ein Hinweis am Beleg nennt den Grund (etwa einen Gesamtrabatt auf keiner Zeile),
- ein [eigener Satz](belege-betraege.md#eigener-steuersatz) bis 25 % mit seinem Betrag; ein Hinweis sagt, was dann gilt,
- bei 19 % oder 7 % von einem Rechnungssteller im Ausland die Frage, ob das [deutsche Umsatzsteuer](belege-betraege.md#eigener-steuersatz) ist,
- Fremdwährung als Originalbeträge, umgerechnet mit dem Umsatzsteuer-Umrechnungskurs des Monats ([Fremdwährung](belege-fremdwaehrung.md)).

Lässt sich eine hochgeladene XML-Datei nicht als E-Rechnung lesen, steht der Fehler am Beleg. Bei einem PDF, dessen eingebettetes XML nicht lesbar ist, geht Haben weiter zur KI-Auslesung. Eine E-Rechnung bringt keine Kategorie mit; Kategorie und Bezahlung kommen aus den [Vorschlägen aus früheren Belegen](belege-ki.md#vorschläge-aus-früheren-belegen).

## E-Rechnung ansehen

Statt der Vorschau zeigt Haben bei einer E-Rechnung die Angaben aus ihrem XML. Maßgeblich ist das XML, nicht das sichtbare PDF (BMF-Schreiben vom 15.10.2024, III C 2 - S 7287-a/23/10001 :007, Rn. 31).

- **Inhalt:** Rechnung, Verkäufer und Käufer, Positionen, Summen mit Umsatzsteuer, Zahlung, Lieferung, Anhänge. Verkäufer, Käufer, Zahlungsempfänger, Steuervertreter, Lieferung, Anhänge und Prozess klappst du bei Bedarf auf.
- **Codes:** Etwa für Einheit, Steuerfall oder Zahlungsart liest du die Bezeichnung; den Code zeigt der Tooltip. Codes ohne hinterlegte Bezeichnung stehen wie in der Rechnung.
- **ZUGFeRD:** Über der Vorschau schaltest du zwischen **E-Rechnung** und **PDF** um; Wort übernehmen und Fundstellen arbeiten im PDF. Bei den Profilen MINIMUM und BASIC-WL, die keine E-Rechnung im Sinne des [§ 14 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html) sind (dasselbe Schreiben, Rn. 30), steht zuerst das PDF. Für ZUGFeRD 1.0 gibt es die Ansicht nicht.
- **Anhänge** aus der Rechnung lädst du einzeln herunter; Adressen darin ruft Haben nicht ab.
- **XML allein:** Den XML-Teil lädst du über `⋯` › **E-Rechnung (XML) herunterladen**.

## E-Rechnung prüfen

OpenBuch prüft jede E-Rechnung beim ersten Öffnen und hält das Ergebnis am Beleg fest. Die Karte **Prüfung der E-Rechnung** ordnet es in Gruppen:

| Gruppe | Was geprüft wird |
| --- | --- |
| Format der Datei | Datei lesbar, Profil reicht als E-Rechnung; bei ZUGFeRD: Nummer, Gesamtbetrag und IBAN im PDF wie in den Daten |
| Pflichtangaben | Angaben nach EN 16931 und [§ 14 Abs. 4 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html), bis 250 € nach [§ 33 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__33.html) |
| Beträge | Positionen, Nachlässe, Steuer je Satz und Summen rechnen auf |
| Codes und Schreibweisen | Rechnungsart, Währung, Länder, Einheiten, Steuerkategorien, IBAN und die deutschen Regeln der XRechnung |
| Amtliche Regeln | Was die Regeln von CEN und KoSIT darüber hinaus finden |

Jeder Befund nennt die Angabe, den Wert, die Regel (etwa `BR-CO-15`) und was zu tun ist. **Prüfbericht (PDF)** fasst alles zusammen.

- **Unsere Regeln** laufen sofort und sagen auf Deutsch, was fehlt. Sie tragen die Kürzel der Norm.
- **Amtliche Regeln** laufen gleich danach im Hintergrund: die des CEN zu EN 16931 (Fassung 1.3.17, Texte auf Englisch) und bei einer XRechnung die der KoSIT (2.6.0). Was beide finden, steht nur einmal da. Warnungen zählen als Hinweis, denn sie führen auch beim amtlichen Prüfwerkzeug nicht zur Ablehnung.
    - Für ZUGFeRD im Profil EXTENDED gibt es keine; bei Rechnungen mit vielen hundert Positionen bricht OpenBuch nach 30 Sekunden ab.
    - Nicht geprüft wird der Aufbau der Datei gegen das XML-Schema.
- **Sehr lange Rechnungen:** Bei mehr als 10.000 Positionen oder 100 Steuersätzen prüft OpenBuch nicht und sagt es dir.
- **Vorsteuer:** Fehlt eine Pflichtangabe nach § 14 Abs. 4 UStG, ist der Vorsteuerabzug unsicher. Mit **Ohne Vorsteuer buchen** lässt du ihn vorerst weg, mit **Vorsteuer doch abziehen** kommt er zurück. Ein Fehler nur im Format ändert daran nichts.
- **Buchen** kannst du trotz Befunden.

## Korrektur anfordern

**Korrektur anfordern** (in der Karte oder unter `⋯`) öffnet eine E-Mail an den Lieferanten. Der Text nennt die Fehler, angehängt sind die Rechnung und der Prüfbericht. Du kannst alles ändern, bevor du sendest; dafür braucht es den [E-Mail-Versand](einrichtung-email.md).

Am Beleg steht danach, wann und bei wem du die Korrektur angefordert hast. Nach 14 Tagen ohne neue Rechnung erinnert der Hinweis daran, und du kannst erneut anfordern.

Das geht auch bei Rechnungen als PDF oder Foto; dort trägst du selbst ein, was fehlt.

## Durch eine korrigierte Rechnung ersetzen

Unter `⋯` › **Durch korrigierte Datei ersetzen** wählst du die neue Rechnung. Der Dialog zeigt beide nebeneinander und die Zahlungen des alten Belegs.

| Alter Beleg | Was passiert |
| --- | --- |
| noch nicht gebucht | Er wird [abgelegt](belege-pruefen.md), der neue übernimmt Kategorie, Kostenstellen, Bezahlung und Notiz. |
| gebucht | Er wird [storniert](belege-stornieren.md), der neue übernimmt die Kontierung. **Ersetzen und buchen** bucht ihn gleich und ordnet ihm die Zahlung zu. |
| gebucht, mit privatem Teil oder nur teilweise abziehbarer Vorsteuer | Wie oben, der neue bleibt aber ein Entwurf: Was privat ist, steht nicht in der Rechnung. Prüfe die Anteile, buche ihn und ordne die Zahlung zu. |

- **Andere Summe:** Ist die neue Rechnung niedriger, bleibt der Rest der Zahlung im [Bankabgleich](bank.md) offen; ist sie höher, ist der Unterschied noch zu zahlen.
- **PDF ohne Rechnungsdaten:** Der neue Beleg bekommt zuerst die Beträge des alten. Prüfe und buche ihn selbst.
- **Schon da:** Kommt die korrigierte Rechnung über das Postfach, schlägt OpenBuch das Ersetzen von selbst vor: wenn sie die alte Nummer nennt, oder wenn Lieferant und Betrag gleich sind und du eine Korrektur angefordert hast.
- **Scheitert etwas**, etwa weil eine Angabe zum Buchen fehlt, bleibt der alte Beleg gebucht und bezahlt.

## Bestell- und Lieferscheinnummer

- **Aus dem Kopf der Rechnung:** Nennt sie mehrere Lieferscheine, steht der erste da; Lieferscheine je Position liest Haben nicht.
- **Wann sie fehlen:** Hat die KI den Beleg neu ausgelesen, fehlen beide. Auch an früher hochgeladenen oder [neu erfassten](belege-stornieren.md) Belegen können sie fehlen; Haben liest deren Datei nicht von selbst noch einmal.
- **Bereinigt:** Es stehen höchstens die ersten 100 Zeichen da. Zeilenumbrüche und andere Steuerzeichen werden zum Leerzeichen; unsichtbare Formatzeichen, auch die für die Schreibrichtung, fallen weg.

## Rechnungen ohne E-Rechnung ab 2027

Zwischen Unternehmern in Deutschland ist die E-Rechnung Pflicht ([§ 14 Abs. 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html)). Bis Ende 2026 darf jeder Lieferant noch Papier oder ein einfaches PDF schicken, 2027 nur noch, wer im Jahr davor höchstens 800.000 € Umsatz hatte ([§ 27 Abs. 38 UStG](https://www.gesetze-im-internet.de/ustg_1980/__27.html)). Fehlt eine nötige E-Rechnung, ist der Vorsteuerabzug unsicher.

Am offenen Beleg steht deshalb der Hinweis „Für diese Rechnung kann eine E-Rechnung nötig sein“, wenn alles zutrifft:

- Haben hat in der Datei keine E-Rechnung erkannt,
- Belegdatum und Leistung liegen ab dem 1.1.2027,
- der Lieferant sitzt in Deutschland (ohne gewählten Kontakt: die USt-IdNr. beginnt mit DE oder fehlt),
- die Rechnung weist Umsatzsteuer aus und beträgt mehr als 250 € brutto (bei einer [Abrechnung über einen Zeitraum](belege-abrechnung.md) zählen die Kosten, nicht die Differenz),
- am Lieferanten ist nichts anderes vermerkt.

Speichern, Buchen, Vorsteuer und Voranmeldung ändern sich nicht. Darf der Lieferant ohne E-Rechnung abrechnen, vermerke es am Kontakt unter **Weitere Angaben › E-Rechnung von diesem Lieferanten**:

| Vermerk | Kein Hinweis |
| --- | --- |
| darf 2027 noch Papier oder einfaches PDF schicken | an Belegen mit Datum bis 31.12.2027 |
| Kleinunternehmer | an allen Belegen ([§ 34a UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__34a.html)) |

An einer erkannten eigenen Ausgangsrechnung oder Gutschrift eines Kunden steht der Hinweis nicht.

Ein Kleinunternehmer weist keine Umsatzsteuer aus; steht sie trotzdem auf seiner Rechnung, ist sie [keine Vorsteuer](belege-betraege.md#summen-gegen-den-beleg-prüfen).

Frag ihn dann, ob er noch Kleinunternehmer ist; wenn nicht, nimm den Vermerk heraus, sonst bleibt der Hinweis aus.

Sonst bitte ihn um eine E-Rechnung:

- **Rückwirkung:** Bezieht sie sich eindeutig auf die erste Rechnung, wirkt die Berichtigung zurück.
- **Ohne E-Rechnung:** Der Abzug kann möglich bleiben, wenn sich die Voraussetzungen aus der vorhandenen Rechnung und weiteren Unterlagen sicher nachweisen lassen.
- **Übergangsregel:** Das Finanzamt beanstandet den Vorsteuerabzug auch nicht, wenn du nach dem, was du weißt, von der Übergangsregel ausgehen durftest ([Fragen und Antworten des BMF](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html), Frage 12b).

Stimm dich im Zweifel mit deiner Steuerberatung ab.

Der Hinweis kann danebenliegen (Fragen 3, 4, 7, 7b und 11 der [Antworten des BMF](https://www.bundesfinanzministerium.de/Content/DE/FAQ/e-rechnung.html)):

- **Zu Unrecht da** ist er bei Fahrausweisen, bei Bescheiden über öffentliche Abgaben (bis 30.6.2030), bei vereinbarten EDI-Verfahren und, solange kein Kontakt gewählt ist, bei ausländischen Lieferanten mit deutscher USt-IdNr. ohne Niederlassung hier.
- **Er fehlt** an Belegen aus einem [Dauerbeleg](belege-dauerbelege.md), an Rechnungen nach § 13b von Lieferanten aus Deutschland und bei Leistungen bis Ende 2026, deren Rechnung erst nach dem 30.6.2027 kommt.
- **Er fehlt auch** bei ZUGFeRD 1.0, MINIMUM und BASIC WL: Haben liest sie, E-Rechnungen im Sinne des Gesetzes sind sie nicht.

## GiroCode auf dem Beleg

Beim Hochladen sucht Haben auf dem Foto oder auf der ersten und letzten PDF-Seite nach einem GiroCode ([EPC-QR-Code](https://www.europeanpaymentscouncil.eu/document-library/guidance-documents/quick-response-code-guidelines-enable-data-capture-initiation), Version 001 oder 002). Das läuft auf deinem Server, auch ohne KI. Bei einer E-Rechnung gelten die Angaben aus der XML-Datei.

Unter **Vorschlag aus dem GiroCode** siehst du Empfänger und IBAN, dazu Betrag und Verwendungszweck, wenn sie im Code stehen. [Prüfe die Bankverbindung](belege-iban.md#abweichende-iban-auf-pdf-oder-foto), bevor du eine IBAN übernimmst.

- Bei Eurobelegen füllt ein Betrag bis 100 Millionen Euro das leere **Gesamt laut Beleg**. Höhere Beträge siehst du nur im Vorschlag. Der Code legt keine Positionen an.
- Liest die KI einen anderen Betrag oder eine andere IBAN, bleiben die KI-Werte stehen. Der Beleg zeigt die Abweichung.
- Nennt der Code die IBAN aus den [Firmendaten](einrichtung-firmendaten.md#firmendaten) und dazu den Firmennamen oder den dort eingetragenen Kontoinhaber, entfällt der Vorschlag.

Bei Dateien über 16 MiB entfällt die Suche. Bei unscharfen Fotos, mehreren Codes oder hoher Auslastung kann der Vorschlag fehlen. Andere QR-Codes wie Zahlungslinks füllen keine Felder.
