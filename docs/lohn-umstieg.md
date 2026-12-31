---
title: "Lohn: Umstieg von einem anderen Lohnprogramm"
description: >-
  Von einem anderen Lohnprogramm oder der Steuerberatung zu OpenBuch wechseln: was dort noch zu tun ist, Mitarbeiter
  aus einer CSV-Datei und die Werte seit Jahresbeginn.
---

# Umstieg beim Lohn

**Personal › Lohn › Umstieg von einem anderen Programm** führt durch den Wechsel. Am einfachsten ist er zum Januar: Dann beginnen alle Jahreswerte bei null.

## Im bisherigen Programm

Hake ab, was erledigt ist:

- **Alle Monate bis zum Wechsel abschließen**, auch offene Korrekturen. OpenBuch berichtigt nur Abrechnungen, die es selbst erstellt hat.
- **Lohnsteuer-Anmeldung und Beitragsnachweise** bis zum letzten Monat senden, dazu die Meldungen zu Eintritten, Austritten und Unterbrechungen.
- **Abmeldung mit Grund 36**, wenn das Programm sie anbietet und du im laufenden Jahr wechselst. Sie ist freiwillig; OpenBuch bereitet dann die [Anmeldung mit Grund 13](lohn-sv.md) vor. Ohne sie läuft die Beschäftigung in den Meldungen einfach weiter.
- **Lohnnachweis an die Berufsgenossenschaft** mit Grund UV06 für die dort abgerechneten Monate, spätestens sechs Wochen nach dem Wechsel. Den Rest des Jahres meldest du mit einem eigenen Lohnnachweis.
- **Unterlagen sichern:** Lohnkonten, Lohnjournale, Beitragsabrechnungen und Meldebescheinigungen aller Beschäftigten, auch der ausgetretenen. Lohnkonten hebst du bis zum Ende des sechsten Jahres nach der letzten Lohnzahlung auf ([§ 41 Abs. 1 EStG](https://www.gesetze-im-internet.de/estg/__41.html)).

## In OpenBuch

1. **Betriebsnummer und Ansprechpartner** stehen unter [Einstellungen › Lohn](lohn-betrieb.md).
2. **[Krankenkassen](lohn-krankenkassen.md)** mit Zusatzbeitrag und Umlagen legst du vor den Mitarbeitern an.
3. **Mitarbeiter** übernimmst du [aus einer CSV-Datei](#mitarbeiter-aus-einer-csv-datei) oder legst sie [einzeln an](lohn-mitarbeiter.md).
4. **Werte seit Jahresbeginn** trägst du beim Wechsel im laufenden Jahr [je Person](#werte-seit-jahresbeginn) ein.

Offene Beträge aus dem alten Programm, etwa noch nicht überwiesene Löhne und Beiträge, gehören in die [Eröffnung](umzug.md) deiner Buchhaltung.

## Mitarbeiter aus einer CSV-Datei

Den Import öffnest du auf der Seite zum Umstieg oder unter **Einstellungen › Import**. Vorschau und Zuordnung der Spalten sind wie bei jedem [CSV-Import](csv-import.md#so-gehst-du-vor); eine leere Vorlage und eine mit Beispielen lädst du dort herunter.

| Feld | Was drinstehen darf |
| --- | --- |
| Beschäftigung | „Minijob“, „Geschäftsführer“ oder leer für sozialversicherungspflichtig; ohne Spalte zählt die Personengruppe |
| Monatsgehalt oder Stundenlohn | Brutto wie `3.200,00`; zum Stundenlohn gehören die Wochenstunden |
| Steuerklasse, Faktor, Kinderfreibeträge, Kirchensteuermerkmal | Wie auf der letzten Abrechnung |
| Beitragsgruppen | Vier Ziffern. Beginnen sie mit 0, ist die Person privat versichert, mit 9 freiwillig gesetzlich |
| Krankenkasse | Betriebsnummer oder Name einer angelegten Kasse; von ihr kommen die Sätze |
| Personalnummer | Leer: die nächste freie |

Wer schon da ist, erkennt OpenBuch an Personalnummer, Steuer-ID, Versicherungsnummer oder Name mit Geburtsdatum und übernimmt ihn nicht noch einmal. Kinder mit Geburtsdatum, Beiträge zur privaten Versicherung und Freibeträge trägst du auf der Seite der Person nach.

## Werte seit Jahresbeginn

Für die Monate, die das bisherige Programm im selben Jahr abgerechnet hat, trägst du je Person die Summen ein. Sie stehen im Lohnkonto oder auf der letzten Abrechnung.

| Werte | Wofür |
| --- | --- |
| Bruttoarbeitslohn, Lohnsteuer, Soli, Kirchensteuer, Beiträge | [Lohnsteuerbescheinigung](lohn-bescheinigung.md) für das ganze Jahr, Lohnsteuer auf Einmalzahlungen |
| Sozialversicherungstage und beitragspflichtiges Entgelt | Beiträge auf [Einmalzahlungen](lohn-abrechnung.md#einmalzahlungen) (§ 23a SGB IV) |
| Entgelt und Stunden zur Unfallversicherung | UV-Jahresmeldung, die immer das ganze Jahr umfasst |
| Steuerfreie und geförderte Beiträge zur [Betriebsrente](lohn-betriebsrente.md) | Freie Beträge des Jahres; die Felder erscheinen, sobald ein Vertrag eingetragen ist |
| Genommener Urlaub und Resturlaub | Beginn des [Urlaubskontos](lohn-abwesenheiten.md#urlaubskonto) |

- Für Einmalzahlungen braucht OpenBuch die Tage und das Entgelt der Sozialversicherung. Fehlen sie, bricht die Abrechnung mit einem Hinweis ab, statt falsch zu rechnen.
- Zahlst du nach einem Wechsel zum Januar bis März etwas Einmaliges, trag die Werte zur Sozialversicherung des Vorjahres ein (Märzklausel, § 23a Abs. 4 SGB IV). Tage, Entgelt und Zusatzbeitrag vom Dezember sind dann Pflicht.
- Für die eingetragenen Monate steht automatisch der Vermerk [Extern abgerechnet](lohn-mitarbeiter.md#kein-lohn-in-haben) an der Person. Monate mit einer Abrechnung in OpenBuch kann ein Vortrag nicht enthalten.
- Steuermerkmale der vorgetragenen Monate kennt OpenBuch nicht und nimmt die der ersten eigenen Abrechnung. Haben sie sich davor geändert, prüf die Bescheinigung vor dem Übermitteln.

Lassen sich die Werte nicht übernehmen oder stehen im Lohnkonto Beträge zu Zeilen, die OpenBuch nicht bescheinigt (Kurzarbeitergeld, Zuschuss zum Mutterschaftsgeld, steuerfreie Reisekosten, Fahrten zur Arbeit), wähl **Zwei, je Programm eine**: Dann bescheinigt das bisherige Programm die Monate bis zum Wechsel, OpenBuch die danach.

Die Werte änderst du jederzeit auf der Seite der Person unter **Vorträge**. Passt eine schon übermittelte Bescheinigung danach nicht mehr, steht sie auf „Korrektur nötig“.

## Früherer Arbeitgeber im selben Jahr

Beginnt jemand im laufenden Jahr bei dir und bringt eine Lohnsteuerbescheinigung mit, trägst du seinen bisherigen Arbeitslohn auf der Seite der Person unter **Vorträge › Früherer Arbeitgeber** ein. Er zählt nur für die Lohnsteuer auf Einmalzahlungen (§ 39b Abs. 3 EStG) und kommt nicht in deine Bescheinigung.
