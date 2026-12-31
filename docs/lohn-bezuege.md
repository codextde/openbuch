---
title: "Bezüge, Abzüge und Lohnarten"
description: >-
  Stundenlohn, Überstunden, Zulagen, Weihnachtsgeld, Sachbezüge, Vorschüsse und Abzüge neben dem Gehalt, einmalig
  oder wiederkehrend, und eigene Lohnarten.
---

# Bezüge und Abzüge

Was neben dem Gehalt gezahlt oder abgezogen wird, trägst du unter **Personal › Lohn** an der Person mit **Bezug oder Abzug hinzufügen** ein: Lohnart wählen, Betrag oder Stunden eintragen, speichern. Ein offener Entwurf rechnet sofort neu, sonst zählt die Eingabe, sobald du den Monat abrechnest.

- **Wie oft:** nur in diesem Monat, jeden Monat, alle drei oder sechs Monate oder einmal im Jahr. Der letzte Monat ist freiwillig.
- Auf der Seite der Person stehen alle Bezüge und Abzüge mit ihrem Beginn.
- **Unpfändbar:** Hat die Person eine [Pfändung](lohn-pfaendung.md#zuschüsse-und-zulagen), hältst du damit einen Bezug heraus, der geschützt ist.
- **Festgeschriebene Monate bleiben, wie sie sind.** Änderst oder löschst du etwas Wiederkehrendes, gilt das ab dem Monat nach dem letzten festgeschriebenen.

## Lohnarten

**Personal › Lohn › Lohnarten** zeigt jede Lohnart mit ihrer Behandlung in Lohnsteuer und Sozialversicherung.

| Gruppe | Lohnarten |
| --- | --- |
| Laufende Bezüge | Stundenlohn, Überstunden, Überstundenzuschlag, Zuschläge für Nacht, Sonntag und Feiertag, auch [ohne Arbeit weitergezahlte](#zuschläge-ohne-arbeit), Zulage, Provision, Minusstunden |
| [Einmalzahlungen](lohn-abrechnung.md#einmalzahlungen) | Weihnachtsgeld, Urlaubsgeld, Prämie, Tantieme, Jubiläumszuwendung, Urlaubsabgeltung, Nachzahlung nach dem Austritt, Abfindung |
| Sachbezüge | Sachbezug bis 50 € im Monat (§ 8 Abs. 2 Satz 11 EStG), Geschenk bis 60 € zu einem persönlichen Anlass (R 19.6 LStR), steuerpflichtiger Sachbezug, Betriebsveranstaltung, Erholungsbeihilfe, Sachgeschenk nach § 37b EStG |
| [Zuschüsse und Fahrten](#zuschüsse-und-fahrten) | Bus und Bahn, Jobticket, Fahrtkosten, Internet, Kindergarten, Mahlzeiten, Dienstreisen, doppelte Haushaltsführung, [Zuschuss zum Mutterschaftsgeld](lohn-erstattung.md#zuschuss-zum-mutterschaftsgeld) |
| [Dienstwagen und Fahrrad](lohn-dienstwagen.md) | trägst du in den Stammdaten ein, nicht hier; einzelne Fahrten und Kilometer des Monats auf der Seite **Lohn** |
| Nur in der Auszahlung | Auslagenersatz, Vorschuss, Abschlag, private Rückzahlung, sonstiger Abzug vom Netto |

Über einer Freigrenze (50 € und 60 €) ist der ganze Betrag steuer- und beitragspflichtig; OpenBuch rechnet dann so und sagt es an der Abrechnung. Dafür zählen alle Sachbezüge des Monats zusammen. Ob 110 € für eine Betriebsveranstaltung schon zweimal im Jahr genutzt sind und ob eine Erholungsbeihilfe im Jahr unter ihrer Grenze bleibt, prüfst du selbst.

**Pauschale Steuern** (15 %, 25 % und 30 %) trägt der Betrieb, die 15 % und 25 % auch neben einem Minijob. Sie stehen auf der Abrechnung getrennt und gehören in die Kennzahlen 41 und 44 der [Lohnsteuer-Anmeldung](lohn-steueranmeldung.md).

**Zuschläge für Nacht, Sonntag und Feiertag** (§ 3b EStG) trägst du mit den geleisteten Stunden ein, bei einem anderen Satz als dem steuerfreien Höchstsatz mit deinem Satz. OpenBuch teilt den Betrag auf: steuerfrei bis zum Höchstsatz aus höchstens 50 € Grundlohn je Stunde, beitragsfrei aus höchstens 25 €; der Rest ist steuer- oder beitragspflichtig. Beispiel: 40 € Grundlohn, 25 %, 20 Stunden sind 200 €, davon 125 € ganz frei und 75 € nur steuerfrei. In der Unfallversicherung zählt auch der freie Teil.

Der **Grundlohn** ist beim Gehalt der Monatslohn durch das 4,35fache der Wochenstunden. Feste monatliche Zulagen, Dienstwagen und Fahrrad, vermögenswirksame Leistungen und monatliche Beiträge der Firma zur Betriebsrente heben ihn (R 3b LStR). Dein Zuschlag bleibt dabei gleich, nur sein freier Teil wächst.

**Wiederkehrende Bezüge** zählen zum regelmäßigen Entgelt, monatlich oder mit ihrem Anteil am Jahr. Danach richten sich Minijob, Übergangsbereich und Jahresarbeitsentgeltgrenze. Steht dieselbe Zahlung auch bei den vertraglichen Sonderzahlungen in den Stammdaten, zählt sie einmal.

**Eigene Lohnart:** Reicht keine feste, legst du mit Namen und Behandlung eine eigene an, bei steuer- und beitragsfreien mit der Vorschrift. Ist sie benutzt, bleibt ihre Behandlung; Name und Archiv gehen weiter.

## Zuschläge ohne Arbeit

Wer regelmäßig nachts, sonntags oder an Feiertagen arbeitet, bekommt die Zuschläge auch, wenn die Arbeit ausfällt. Steht so ein Tag im Monat, zeigt **Personal › Lohn** an der Person den Betrag mit der Rechnung; **Zuschläge übernehmen** trägt ihn ein. Grundlage sind die [Abwesenheiten](lohn-abwesenheiten.md) und die Arbeitszeit in den Stammdaten.

| Grund | Welche Monate zählen |
| --- | --- |
| Urlaub (§ 11 BUrlG) | die drei vor dem Urlaub |
| Krankheit (§ 4 EFZG) | die drei vor der Krankheit |
| Freier Feiertag (§ 2 EFZG) | die drei vor dem Monat |
| Beschäftigungsverbot (§ 18 MuSchG) | die drei vor der Schwangerschaft, gerechnet mit 280 Tagen vor dem Geburtstermin |

- OpenBuch teilt die Zuschläge der drei Monate durch die geleisteten Stunden und nimmt das Ergebnis mal die ausgefallenen. Eine Lohnerhöhung seitdem zählt mit. Gibt es davor noch keine Abrechnung, zählt der Monat selbst.
- **Diese Beträge sind steuer- und beitragspflichtig.** Frei sind Zuschläge nur für Stunden, in denen wirklich gearbeitet wurde (§ 3b Abs. 1 EStG).
- Bei Krankheit und am Feiertag steht der Person zu, was sie ohne den Ausfall verdient hätte. Gibt es einen Dienstplan, rechnest du damit und trägst den Betrag selbst ein.
- **In der [Kurzarbeit](lohn-kurzarbeit.md)** zählen für den Durchschnitt nur die Stunden, die nicht ausgefallen sind. Für kranke Tage und Feiertage in einem Monat mit Kurzarbeit schlägt OpenBuch nichts vor: Zuschläge gibt es dort nur für Stunden, in denen gearbeitet worden wäre. Diese trägst du selbst ein.
- Der Betrag geht in den Antrag auf [Erstattung](lohn-erstattung.md) ein. Bei einem Beschäftigungsverbot nur für einen Teil der Stunden trägst du ihn selbst ein.

## Zuschüsse und Fahrten

Diese Zuschüsse kosten weniger als dieselbe Gehaltserhöhung, weil Steuer und Beiträge ganz oder zum Teil wegfallen. Das gilt nur, wenn du sie zusätzlich zum vereinbarten Lohn zahlst, nicht statt eines Teils davon (§ 8 Abs. 4 EStG).

| Lohnart | Steuer | Grenze |
| --- | --- | --- |
| Zuschuss zu Bus und Bahn, Jobticket von der Firma | frei | Fahrkarten zur Arbeit und im Nahverkehr, auch das Deutschlandticket. Zeile 17 der Lohnsteuerbescheinigung |
| Fahrtkostenzuschuss fürs Auto | 15 % vom Betrieb | 0,38 € je Kilometer der einfachen Strecke und Arbeitstag; ohne Nachweis 15 Tage im Monat bei einer Fünftagewoche. Zeile 18 |
| Internetzuschuss | 25 % vom Betrieb | bis 50 € im Monat mit einer Erklärung der Person, darüber mit Rechnungen |
| Kindergartenzuschuss | frei | was die Betreuung außer Haus kostet, bis zur Schulpflicht, gegen die Rechnung im Original |
| Mahlzeiten vom Betrieb | 25 % vom Betrieb | Sachbezugswert je Frühstück und Hauptmahlzeit (2026: 2,37 € und 4,57 €; 2027: 2,43 € und 4,70 €) |
| Verpflegung auf Dienstreisen | frei | 14 € und 28 € am Tag. Zeile 20 |
| Verpflegung über der Pauschale | 25 % vom Betrieb | noch einmal derselbe Betrag |
| Kilometergeld für Dienstfahrten | frei | 0,30 € je gefahrenem Kilometer mit dem Auto, sonst 0,20 € |
| Doppelte Haushaltsführung | frei | für die Wohnung im Inland höchstens 1.000 € im Monat. Zeile 21 |

Bei Fahrtkosten, Mahlzeiten und Kilometergeld rechnet der Dialog den Betrag aus Kilometern, Tagen oder Stück. Die Entfernung trägst du selbst ein: Eine Karte im Internet bekäme sonst die Wohnadresse. Ob eine Grenze eingehalten ist, prüfst du selbst; was darüber liegt, trägst du als **Zulage** ein.

- Einen Zuschuss für Mahlzeiten im Restaurant oder über eine App behandelst du wie der Anbieter ihn ausweist. Betreibst du selbst eine Kantine, kommt Umsatzsteuer dazu, die OpenBuch hier nicht bucht.
- Dienstreisen rechnest du besser als [Reisekosten](reisekosten.md) ab: Dort rechnet OpenBuch Pauschalen, gestellte Mahlzeiten und die Dreimonatsfrist. Was dort steht, trägst du hier nicht noch einmal ein.
- Stellst du auf einer Dienstreise eine Mahlzeit, trägst du in der Lohnsteuerbescheinigung den Großbuchstaben **M** selbst ein.

## Stundenlohn

Setz in den Stammdaten **Lohn nach Stunden** und trag Stundenlohn und Arbeitszeit je Wochentag ein. Aus beiden rechnet OpenBuch den üblichen Monatslohn (Stunden der Woche mal 13 durch 3); nach ihm richten sich Minijob und Übergangsbereich.

Jeden Monat trägst du die gearbeiteten Stunden ein. Stunden für Feiertage, Urlaub und Krankheit schlägt OpenBuch aus den [Abwesenheiten](lohn-abwesenheiten.md#stundenlohn) vor. Ohne Stunden gibt es keine Abrechnung. Überstunden rechnen mit demselben Satz, der Zuschlag mit 25 % davon; einen anderen Satz trägst du am Bezug ein. Bei einem Gehalt kommt der Satz aus Gehalt und Arbeitszeit.

## Vorschuss und Abschlag

- **Vorschuss auszahlen:** kommt mit dem Lohn des Monats und wird ab dem nächsten Monat mit der Auszahlung verrechnet, so lange, bis er getilgt ist. Zahlt die Person privat zurück, trägst du **Vorschuss privat zurückgezahlt** ein.
- **Abschlag, schon gezahlt:** ein Teil dieses Lohns, den du vorab überwiesen hast. Er mindert die Auszahlung.
- Sind die Abzüge höher als der Lohn, ist die Auszahlung 0 und der Rest wird ein Vorschuss.

Verrechnet wird ohne Prüfung der Pfändungsgrenze. Eine eingetragene [Lohnpfändung](lohn-pfaendung.md) geht vor. Bei Darlehen an Beschäftigte mit Zinsvorteil hilft OpenBuch nicht.
