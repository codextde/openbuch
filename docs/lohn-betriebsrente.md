---
title: "Betriebsrente und vermögenswirksame Leistungen"
description: >-
  Beiträge zur Betriebsrente und vermögenswirksame Leistungen abrechnen: Gehaltsumwandlung, Zuschuss, freie Beträge im Jahr,
  Förderbetrag, Buchung, Überweisung an den Anbieter und Grenzen.
---

# Betriebsrente und vermögenswirksame Leistungen

Beides trägst du in den [Stammdaten](lohn-mitarbeiter.md) der Person ein, je Vertrag mit Anbieter, Beginn und Beitrag. OpenBuch rechnet es jeden Monat mit, bucht es und stellt die [Überweisung](lohn-buchung.md#zahlungen-an-dritte) bereit.

## Betriebsrente

OpenBuch rechnet Beiträge an eine Direktversicherung, eine Pensionskasse oder einen Pensionsfonds, die für die Person Kapital ansparen:

- **Beitrag der Firma:** kommt zusätzlich zum Lohn.
- **Umwandlung aus dem Lohn:** Die Person verzichtet auf Lohn, der Betrag geht in den Vertrag. Der Lohn vor Steuern sinkt entsprechend. Stammt der Betrag aus einer Einmalzahlung wie Weihnachtsgeld, kreuzt du das an und trägst die Einmalzahlung in diesem Monat als [Bezug](lohn-bezuege.md) ein.
- **Zuschuss auf die Umwandlung:** 15 %, soweit die Firma dadurch Beiträge zur Sozialversicherung spart (§ 1a Abs. 1a BetrAVG). Weniger geht nur nach einem Tarifvertrag oder wenn die Ersparnis kleiner ist, etwa bei einem Lohn über der Beitragsbemessungsgrenze.

Den Rhythmus wählst du: jeden Monat, alle drei Monate, halbjährlich oder einmal im Jahr, gezählt ab dem ersten Beitrag. **Ruht** setzt den Vertrag aus, etwa in der Elternzeit; ohne Lohn im Monat wird ohnehin nichts umgewandelt.

### Freie Beträge im Jahr

| | 2026 | 2027 |
|---|---:|---:|
| Steuerfrei: 8 % der Beitragsbemessungsgrenze (§ 3 Nr. 63 EStG) | 8.112 € | 8.496 € |
| Beitragsfrei: 4 % (§ 1 Abs. 1 Satz 1 Nr. 9 SvEV) | 4.056 € | 4.248 € |

Die Beträge gelten für das Kalenderjahr, auch wenn der Vertrag erst im Herbst beginnt (BMF-Schreiben vom 16. Dezember 2026, Rn. 28). OpenBuch zählt mit und füllt sie zuerst mit dem Beitrag der Firma, dann mit der Umwandlung und ihrem Zuschuss (Rn. 31). Was über 4 % liegt, ist beitragspflichtig; was über 8 % liegt, auch steuerpflichtig. Beides steht als eigene Zeile auf der Abrechnung.

Hat das bisherige Programm in diesem Jahr schon Beiträge abgerechnet, trägst du sie unter **Vorträge** bei der Person ein ([Umstieg](lohn-umstieg.md)).

### Förderbetrag für Geringverdiener

Zahlt die Firma zusätzlich zum Lohn einen Beitrag, bekommt sie davon 30 % über die [Lohnsteuer-Anmeldung](lohn-steueranmeldung.md) zurück (§ 100 EStG, Kennzahlen 45 und 90):

| | 2026 | 2027 |
|---|---:|---:|
| Laufender Lohn im Monat höchstens | 2.575 € | 3.186 € |
| Beitrag der Firma im Jahr | 240 € bis 960 € | 240 € bis 1.200 € |
| Förderbetrag im Jahr höchstens | 288 € | 360 € |

Du kreuzt **Förderbetrag für Geringverdiener nutzen** an. OpenBuch prüft jeden Monat Lohn und Mindestbeitrag und sagt auf der Abrechnung, wenn es ihn nicht gibt. Dafür muss der Vertrag eine Rente oder einen Auszahlungsplan vorsehen und seine Abschlusskosten über die Laufzeit verteilen (§ 100 Abs. 3 Nr. 4 und 5 EStG); das siehst du im Vertrag nach. Gab es den Vertrag schon 2016, trägst du den damaligen Jahresbeitrag der Firma ein: Gefördert ist dann höchstens, was seitdem dazugekommen ist.

### Wann OpenBuch nicht rechnet

- mit Steuerklasse VI, denn steuerfrei ist der Beitrag nur im ersten Dienstverhältnis,
- bei pauschal besteuerten Aushilfen und kurzfristig Beschäftigten; im Minijob nur bis 4 %, und dafür brauchst du die Erklärung der Person, dass sie keinen anderen Hauptarbeitgeber hat,
- Altverträge mit 20 % Pauschalsteuer (§ 40b EStG in der Fassung von 2004), Direktzusage, Unterstützungskasse und umlagefinanzierte Kassen wie die VBL.

Bei Gesellschafter-Geschäftsführern muss die Zusage einem Fremdvergleich standhalten, sonst ist sie eine verdeckte Gewinnausschüttung. Kläre das mit deiner Steuerberatung.

### Mitteilung an den Anbieter

Spätestens zwei Monate nach dem Jahresende teilst du dem Anbieter mit, wie die Beiträge der Person versteuert sind: steuerfrei nach § 3 Nr. 63 EStG, nach § 100 EStG oder als Lohn (§ 5 Abs. 2 LStDV). Sie entfällt, wenn er dir geschrieben hat, dass er es schon weiß. Die Beträge stehen auf den Abrechnungen.

## Vermögenswirksame Leistungen

Du trägst Institut, Betrag im Monat und den Anteil der Firma ein. Der Anteil ist steuer- und beitragspflichtiger Lohn (§ 2 Abs. 6 des 5. VermBG); der ganze Betrag geht nach dem Netto ab und an das Institut. Bei 40,00 € mit 26,59 € von der Firma zahlt die Person also 13,41 € aus ihrem Netto. Für Geschäftsführer einer GmbH oder UG gibt es sie nicht (§ 1 Abs. 3 Nr. 1).

Ob die Person die Arbeitnehmer-Sparzulage bekommt, klärt sie mit ihrer Steuererklärung; die Bescheinigung dafür schickt das Institut.

## Buchung

| Vorgang | SKR03 | SKR04 |
|---|---|---|
| Beiträge zur Betriebsrente, abzüglich Förderbetrag | 4165 | 6140 |
| Anteil der Firma an den vermögenswirksamen Leistungen | 4170 | 6080 |
| Offen an den Anbieter der Betriebsrente | 1748 | 3725 |
| Offen an das Institut | 1750 | 3770 |

Der Förderbetrag mindert die Verbindlichkeit beim Finanzamt und den Aufwand. Die Zahlung ordnest du im [Bankabgleich](bank-abgleich.md) als **Einbehalte vom Lohn an Dritte** oder **Vermögensbildung für Mitarbeiter** zu.

## Vertrag ändern und beenden

Einen neuen Beitrag trägst du in den Stammdaten ein und wählst unter **Gilt ab** den ersten Monat. Endet der Vertrag, setzt du den letzten Beitrag; entfernt würde er auch in früheren Monaten fehlen. Eine andere Bankverbindung oder Vertragsnummer ändert nur die Zahlung, keine festgeschriebene Abrechnung.
