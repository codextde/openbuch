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
- **Festgeschriebene Monate bleiben, wie sie sind.** Änderst oder löschst du etwas Wiederkehrendes, gilt das ab dem Monat nach dem letzten festgeschriebenen.

## Lohnarten

**Personal › Lohn › Lohnarten** zeigt jede Lohnart mit ihrer Behandlung in Lohnsteuer und Sozialversicherung.

| Gruppe | Lohnarten |
| --- | --- |
| Laufende Bezüge | Stundenlohn, Überstunden, Überstundenzuschlag, Zuschläge für Nacht, Sonntag und Feiertag, Zulage, Provision, Minusstunden |
| [Einmalzahlungen](lohn-abrechnung.md#einmalzahlungen) | Weihnachtsgeld, Urlaubsgeld, Prämie, Tantieme, Jubiläumszuwendung, Urlaubsabgeltung, Nachzahlung nach dem Austritt, Abfindung |
| Sachbezüge | Sachbezug bis 50 € im Monat (§ 8 Abs. 2 Satz 11 EStG), Geschenk bis 60 € zu einem persönlichen Anlass (R 19.6 LStR), steuerpflichtiger Sachbezug, Betriebsveranstaltung, Erholungsbeihilfe, Sachgeschenk nach § 37b EStG |
| [Dienstwagen](lohn-dienstwagen.md) | trägst du in den Stammdaten ein, nicht hier |
| Nur in der Auszahlung | Auslagenersatz, Vorschuss, Abschlag, private Rückzahlung, sonstiger Abzug vom Netto |

Über einer Freigrenze (50 € und 60 €) ist der ganze Betrag steuer- und beitragspflichtig; OpenBuch rechnet dann so und sagt es an der Abrechnung. Dafür zählen alle Sachbezüge des Monats zusammen. Ob 110 € für eine Betriebsveranstaltung schon zweimal im Jahr genutzt sind und ob eine Erholungsbeihilfe im Jahr unter ihrer Grenze bleibt, prüfst du selbst.

**Pauschale Steuern** (25 % und 30 %) trägt der Betrieb, die 25 % auch neben einem Minijob. Sie stehen auf der Abrechnung getrennt und gehören in die Kennzahlen 41 und 44 der [Lohnsteuer-Anmeldung](lohn-steueranmeldung.md).

**Zuschläge für Nacht, Sonntag und Feiertag** (§ 3b EStG) trägst du mit den geleisteten Stunden ein, bei einem anderen Satz als dem steuerfreien Höchstsatz mit deinem Satz. OpenBuch teilt den Betrag auf: steuerfrei bis zum Höchstsatz aus höchstens 50 € Grundlohn je Stunde, beitragsfrei aus höchstens 25 €; der Rest ist steuer- oder beitragspflichtig. Beispiel: 40 € Grundlohn, 25 %, 20 Stunden sind 200 €, davon 125 € ganz frei und 75 € nur steuerfrei. Beim Gehalt ist der Grundlohn das Gehalt durch das 4,35fache der Wochenstunden (R 3b LStR), ohne Zulagen. In der Unfallversicherung zählt auch der freie Teil.

**Wiederkehrende Bezüge** zählen zum regelmäßigen Entgelt, monatlich oder mit ihrem Anteil am Jahr. Danach richten sich Minijob, Übergangsbereich und Jahresarbeitsentgeltgrenze. Steht dieselbe Zahlung auch bei den vertraglichen Sonderzahlungen in den Stammdaten, zählt sie einmal.

**Eigene Lohnart:** Reicht keine feste, legst du mit Namen und Behandlung eine eigene an, bei steuer- und beitragsfreien mit der Vorschrift. Ist sie benutzt, bleibt ihre Behandlung; Name und Archiv gehen weiter.

## Stundenlohn

Setz in den Stammdaten **Lohn nach Stunden** und trag Stundenlohn und Arbeitszeit je Wochentag ein. Aus beiden rechnet OpenBuch den üblichen Monatslohn (Stunden der Woche mal 13 durch 3); nach ihm richten sich Minijob und Übergangsbereich.

Jeden Monat trägst du die gearbeiteten Stunden ein. Stunden für Feiertage, Urlaub und Krankheit schlägt OpenBuch aus den [Abwesenheiten](lohn-abwesenheiten.md#stundenlohn) vor. Ohne Stunden gibt es keine Abrechnung. Überstunden rechnen mit demselben Satz, der Zuschlag mit 25 % davon; einen anderen Satz trägst du am Bezug ein. Bei einem Gehalt kommt der Satz aus Gehalt und Arbeitszeit.

## Vorschuss und Abschlag

- **Vorschuss auszahlen:** kommt mit dem Lohn des Monats und wird ab dem nächsten Monat mit der Auszahlung verrechnet, so lange, bis er getilgt ist. Zahlt die Person privat zurück, trägst du **Vorschuss privat zurückgezahlt** ein.
- **Abschlag, schon gezahlt:** ein Teil dieses Lohns, den du vorab überwiesen hast. Er mindert die Auszahlung.
- Sind die Abzüge höher als der Lohn, ist die Auszahlung 0 und der Rest wird ein Vorschuss.

Verrechnet wird ohne Prüfung der Pfändungsgrenze. Bei Darlehen an Beschäftigte mit Zinsvorteil, Pfändungen und Abtretungen hilft OpenBuch nicht.
