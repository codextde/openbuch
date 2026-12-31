---
title: "Dienstwagen als Sachbezug im Lohn"
description: >-
  Dienstwagen von Angestellten und Gesellschafter-Geschäftsführern nach der Listenpreismethode abrechnen: Stammdaten,
  Beiträge, Buchung mit Umsatzsteuer, Fahrzeugwechsel und Grenzen.
---

# Dienstwagen

Überlässt der Betrieb Angestellten oder dem Gesellschafter-Geschäftsführer einen Wagen auch für private Fahrten, kreuzt du in den [Stammdaten](lohn-mitarbeiter.md) **Dienstwagen, auch für private Fahrten** an ([#2293](https://github.com/Speicherstadt/haben/issues/2293)). Haben rechnet den Sachbezug nach der Listenpreismethode (§ 8 Abs. 2 Sätze 2 und 3 EStG):

- **Private Fahrten:** je Monat 1 % des Bruttolistenpreises. Das ist die Preisempfehlung bei Erstzulassung mit Sonderausstattung und Umsatzsteuer, auf volle 100 € abgerundet (R 8.1 Abs. 9 Nr. 1 Satz 6 LStR).
- **Fahrten zur ersten Tätigkeitsstätte:** je Monat 0,03 % des Listenpreises für jeden Kilometer der einfachen Entfernung, auf volle Kilometer abgerundet (BMF-Schreiben vom 3. März 2022, Rn. 9). Es zählt, dass der Wagen für diese Fahrten genutzt werden kann (§ 8 Abs. 2 Satz 3 EStG): Der Zuschlag gilt auch in Monaten ohne solche Fahrten, etwa im Homeoffice (Rn. 12). Fahrten zu einem Sammelpunkt oder in ein weiträumiges Tätigkeitsgebiet stehen gleich (Rn. 1).
    - **0 Kilometer** trägst du ein, wenn die Entfernung unter einem Kilometer liegt, wenn es keine erste Tätigkeitsstätte gibt oder wenn ein Nutzungsverbot für diese Fahrten mit Unterlagen belegt ist (Rn. 19, zum gleichgestellten schriftlichen Verzicht Rn. 20). Die Unterlagen gehören als Beleg zum Lohnkonto.
- **Zeitraum:** von **Überlassen ab** bis **Überlassen bis**. Ein angefangener Monat zählt voll (R 8.1 Abs. 9 Nr. 1 Satz 4 LStR). Den Beginn trägst du selbst ein: Auch nachgeholte Monate ab diesem Tag bekommen den Sachbezug.

Bei 42.000,00 € Listenpreis und 15 km sind das 420,00 € und 189,00 € im Monat. Das Formular zeigt die Werte, sobald Listenpreis, Entfernung und Beginn eingetragen sind.

Der Sachbezug zählt zum Brutto und wird mit dem Gehalt versteuert. Bei sozialversicherungspflichtig Angestellten gehört er auch zum Arbeitsentgelt (§ 14 Abs. 1 SGB IV, § 1 und § 3 Abs. 1 Satz 3 SvEV): Er trägt Beiträge und Umlagen bis zur Beitragsbemessungsgrenze und zählt für den Übergangsbereich und die Jahresarbeitsentgeltgrenze. Beim Mindestlohn zählt er nicht mit.

Ausgezahlt wird er nicht: Die Auszahlung ist das Netto ohne den Sachbezug. Reicht der Barlohn für die Abzüge nicht, etwa in einem Monat mit unbezahlten Tagen, zahlt OpenBuch nichts aus und merkt den Rest als überzahlt vor; er geht vom nächsten Lohn ab. [Entgeltabrechnung](lohn-abrechnung.md#entgeltabrechnung) und [Lohnkonto](lohn-abrechnung.md#lohnkonto) weisen ihn aus.

## Buchung und Umsatzsteuer

Den Sachbezug bucht Haben beim [Festschreiben](lohn-buchung.md#buchung) als eigenen Personalaufwand und zugleich als Erlös: Die Überlassung des Wagens gegen Arbeitsleistung ist ein Umsatz. Konten und Beispiel stehen unter [Buchungssätze](buchhaltung-buchungssaetze-lohn.md#mit-dienstwagen).

- **Umsatzsteuer:** Haben rechnet sie mit 19 % aus dem Sachbezug heraus. Das ist die Vereinfachung nach Abschnitt 15.23 Abs. 11 UStAE: Statt der Ausgaben für den Wagen (Abs. 10) dürfen die lohnsteuerlichen Werte als Bruttowerte angesetzt werden. Bei 609,00 € sind das 511,76 € Erlös und 97,24 € Umsatzsteuer.
- **Kleinunternehmer:** Haben bucht den Erlös ohne Umsatzsteuer. Es zählt der Stand am Monatsende. Setzt du den Haken [Kleinunternehmer](einrichtung-kleinunternehmer.md#wechsel-zum-kleinunternehmer) erst im Lauf des Jahres, gilt er ab dem 1. Januar, auch für frühere Monate, die du danach abrechnest. Nimmst du ihn heraus, kommt die Umsatzsteuer ab dem Monat hinzu, in dem der Tag bei [Regelbesteuerung ab](einrichtung-kleinunternehmer.md#wechsel-zur-regelbesteuerung) liegt, ohne Angabe der Tag des Speicherns.
- **Voranmeldung:** Der Erlös zählt in Kz 81 des abgerechneten Monats, bei Ist- wie bei Soll-Versteuerung: Das Entgelt ist die Arbeitsleistung des Monats (tauschähnlicher Umsatz, Abschnitt 15.23 Abs. 9 und 10 UStAE), eine spätere Zahlung gibt es nicht. Ein Storno nimmt Buchung und Steuer in diesem Monat zurück. Ist die Voranmeldung des Monats beim Festschreiben oder beim Storno schon gesendet, zeigt der [Abgleich im Journal](buchhaltung-abgleich.md#voranmeldungen) sie als abweichend. Dann ist eine [berichtigte Anmeldung](umsatzsteuer-abgeben.md#berichtigte-anmeldung) fällig.
- **Gesellschaftsrechtlich veranlasst:** Beruht die Überlassung nicht auf dem Anstellungsvertrag, sondern auf dem Gesellschaftsverhältnis (verdeckte Gewinnausschüttung), ist sie keine Gegenleistung für Arbeit. Dann gilt § 3 Abs. 9a Nr. 1 UStG mit den Ausgaben als Bemessung (§ 10 Abs. 4 Satz 1 Nr. 2 UStG). Das rechnet Haben nicht, kläre den Fall mit deiner Steuerberatung.
- **Gehaltsumwandlung:** Überlässt die Gesellschaft den Wagen gegen einen Teil des Barlohns, kann die Bemessung vom lohnsteuerlichen Wert abweichen ([#3084](https://github.com/Speicherstadt/haben/issues/3084)). Haben bucht immer den Sachbezug der Abrechnung, kläre auch das mit deiner Steuerberatung.
- **Gesamtumsatz nach § 19 UStG:** Der Erlös zählt mit ([Gesamtumsatz](auswertungen-gesamtumsatz.md)).

### Eigene Konten auf den Nummern

Die Nummern der Konten für Sachzuwendungen und Fahrtkosten verwendet Haben jetzt selbst. Hast du schon ein [eigenes Konto](buchhaltung-eigene-konten.md) auf 4152, 4153 oder 4175 bzw. 6072, 6073 oder 6090 angelegt, meldet „Kette prüfen“ es unter [Kontenkollisionen](buchhaltung-siegel.md#kontenkollisionen). Lässt es sich noch [löschen](buchhaltung-eigene-konten.md#ändern-archivieren-löschen), lösche es; sonst kläre den Umgang mit deiner Steuerberatung.

## Was Haben nicht rechnet

- Elektro- und Plug-in-Hybridfahrzeuge, auch wenn für sie der volle Listenpreis gilt, und ein Dienstwagen im Minijob. Für die meisten dieser Fahrzeuge gilt ein geminderter Listenpreis (§ 6 Abs. 1 Nr. 4 Satz 2 Nr. 1 bis 5 EStG). Die Umsatzsteuer rechnet nach Auffassung der Finanzverwaltung aber mit dem vollen (Abschnitt 15.23 Abs. 11 Satz 2 Nr. 1 UStAE, [#3084](https://github.com/Speicherstadt/haben/issues/3084)). Beides lässt sich speichern; für die Monate mit Dienstwagen entsteht dann kein Entwurf, der Grund steht am Namen.
- ein Nutzungsentgelt oder eine Zuzahlung zu den Anschaffungskosten, die den Wert mindern (R 8.1 Abs. 9 Nr. 4 und 4a LStR), und die Begrenzung auf die Gesamtkosten des Wagens (Kostendeckelung, BMF-Schreiben vom 3. März 2022, Rn. 8),
- die Pauschalierung der Fahrten zur ersten Tätigkeitsstätte mit 15 % (§ 40 Abs. 2 Satz 2 Nr. 1 EStG), die Bewertung einzelner Fahrten, Familienheimfahrten und das Fahrtenbuch.

Für Elektro- und Hybridautos, einzelne Fahrten und ein Nutzungsentgelt rechnet der [Rechner für den Dienstwagen](anlagen-arbeitsweg.md#dienstwagen-für-mitarbeiter-und-geschäftsführer) den Monatsbetrag aus. Du trägst ihn als steuerpflichtigen Sachbezug ein und lässt den Dienstwagen in den Stammdaten frei.

Ein Monat ganz ohne Gehalt, etwa in der Elternzeit, bekommt keine Abrechnung und damit auch keinen Sachbezug. Bleibt der Wagen in dieser Zeit überlassen, kläre das mit deiner Steuerberatung.

Die Privatnutzung im [Anlagenverzeichnis](anlagen-firmenwagen.md) ist die des Unternehmers; der Wagen von Angestellten und Geschäftsführern gehört in ihre Abrechnung.

## Fahrzeugwechsel

Je Mitarbeiter und Monat gibt es einen Dienstwagen. Beim Wechsel änderst du die Angaben und wählst unter **Gilt ab** den ersten Monat mit dem neuen Wagen. Die Monate davor behalten den alten, auch wenn du einen davon später stornierst und neu rechnest.

Im Monat des Wechsels zählt der Listenpreis des Wagens, der überwiegend überlassen ist (BMF-Schreiben vom 3. März 2022, Rn. 15). Ist es der neue, gilt die Änderung ab diesem Monat, sonst ab dem nächsten.
