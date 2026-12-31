---
title: "Lohnsteuerbescheinigung übermitteln und ausdrucken"
description: >-
  Die elektronische Lohnsteuerbescheinigung: Frist, Werte je Zeile, Übermittlung bis 2025 und ab 2026,
  Ausdruck, Korrektur und Storno.
---

# Lohnsteuerbescheinigung

Nach dem Abschluss des Lohnkontos, am Ende des Jahres oder mit dem Austritt, übermittelt der Arbeitgeber für jeden Arbeitnehmer die elektronische Lohnsteuerbescheinigung (§ 41b Abs. 1 EStG) und gibt ihm einen Ausdruck nach amtlichem Muster.

Übermitteln musst du bis zum letzten Tag im Februar des Folgejahres (§ 93c Abs. 1 Nr. 1 AO; fällt er auf ein Wochenende, der nächste Werktag).

**Lohnsteuerbescheinigungen** in der Mitarbeiterliste unter **Personal › Lohn** führt zur Seite des Jahres.

**Werte:** Haben nimmt sie aus den festgeschriebenen, nicht stornierten Abrechnungen des Jahres (Lohnzahlungszeitraum, § 38a Abs. 1 Satz 2 EStG). Die Seite zeigt sie mit den Zeilen des Musters; das ist zugleich die Ausfüllliste für Mein ELSTER:

| Zeile | Inhalt | Aus den Abrechnungen |
| --- | --- | --- |
| 1 | Bescheinigungszeitraum | Eintritt bzw. 1. Januar bis Austritt bzw. 31. Dezember; bei einer Zahlung in einem Jahr nach dem Austritt der Monat der Zahlung |
| 2 | Anzahl der Großbuchstaben U | mindestens fünf Arbeitstage hintereinander ohne Lohn, etwa Krankengeld, Elternzeit oder unbezahlter Urlaub (§ 41 Abs. 1 Satz 5 EStG) |
| 3 | Bruttoarbeitslohn | steuerpflichtiger Arbeitslohn mit Einmalzahlungen |
| 4 bis 6 | Lohnsteuer, Soli, Kirchensteuer des Arbeitnehmers | einbehaltene Beträge abzüglich der Erstattung im [Jahresausgleich](lohn-jahresausgleich.md) |
| 10 (2025: 19) | Entschädigungen und Arbeitslohn für mehrere Jahre | Abfindungen und Jubiläumszuwendungen, in Zeile 3 enthalten |
| 15 | Zuschuss zum Mutterschaftsgeld | [übernommene Zuschüsse](lohn-erstattung.md#zuschuss-zum-mutterschaftsgeld) (ab 2026) |
| 17, 18, 20, 21 | Jobticket, pauschal besteuerter Fahrtkostenzuschuss, Verpflegung auf Dienstreisen, doppelte Haushaltsführung | die [Bezüge](lohn-bezuege.md#zuschüsse-und-fahrten) dieser Lohnarten (ab 2026) |
| freie Zeile, ab 2027 16c | Steuerfreie [Aktivrente](lohn-besondere-gruppen.md#aktivrente) | in Zeile 3 nicht enthalten; 2026 mit der Bezeichnung „SteuerfreibetragAktivrente“ |
| 22a, 23a | Arbeitgeber- und Arbeitnehmeranteil zur Rentenversicherung | Anteile aus den Abrechnungen; der Beitrag des Betriebs für versicherungsfreie Rentner gehört nicht dazu |
| 22b, 23b | Dasselbe für ein [Versorgungswerk](lohn-besondere-gruppen.md#versorgungswerk) | Zuschuss; der Anteil der Person nur, wenn der Betrieb ihn überweist |
| 24a bis 24c | Steuerfreie Zuschüsse zur freiwilligen gesetzlichen und zur privaten Krankenversicherung, dazu zur Pflegeversicherung | Zuschüsse aus den Abrechnungen |
| 25 bis 27 | Arbeitnehmerbeiträge zur Kranken- (mit Zusatzbeitrag), Pflege- und Arbeitslosenversicherung | Anteile aus den Abrechnungen; bei freiwillig Versicherten in 25 und 26 der ganze Beitrag, den die Firma abführt |
| 28 (2025) | Private Basiskranken- und Pflege-Pflichtversicherung des Geschäftsführers | Summe der Monatsbeträge aus dem Lohnsteuerabzug. Für Monate mit höherer [Mindestvorsorgepauschale](https://ao.bundesfinanzministerium.de/lsth/2025/B-Anhaenge/Anhang-23/I/inhalt.html) zählt diese. |
| links | Steuerklasse mit Faktor, Kinderfreibeträge, Kirchensteuermerkmal, Freibetrag und Hinzurechnungsbetrag im Jahr | Stand der letzten Abrechnung, Änderungen im Jahr mit Datum |
| links (ab 2026) | Privater Basisbeitrag im Monat | Betrag der letzten Abrechnung |

Beiträge auf steuerfreien Lohn gehören nicht in die Zeilen 22 bis 27 (Lohnsteuer-Handbuch 2026, Anhang 23 I). Das betrifft die Aktivrente, Beiträge zur [Betriebsrente](lohn-betriebsrente.md) über 4 % der Beitragsbemessungsgrenze und Zuschläge über 25 € Grundlohn. OpenBuch teilt die Beiträge des Zeitraums nach dem Verhältnis von steuerpflichtigem zu beitragspflichtigem Lohn; bei freiwillig und privat Versicherten bleiben Kranken- und Pflegeversicherung ganz. Ist [freigestellter Lohn](lohn-ausland.md) auf einzelne Monate beschränkt, bleiben stattdessen die Beiträge dieser Monate weg, weil sie sich ihm unmittelbar zuordnen lassen.

Wer vor dieser Aufteilung schon eine Bescheinigung übermittelt hat, sieht sie als **abweichend** und übermittelt eine Korrektur.

Zahlst du in einem Jahr nach dem Austritt in mehreren Monaten, braucht jede Zahlung eine eigene Bescheinigung (BMF-Schreiben vom 5. September 2024). Das lehnt OpenBuch ab; gib sie in Mein ELSTER ab.

Der Gesellschafter-Geschäftsführer ohne Sozialversicherung hat keine Beiträge in den Zeilen 22 bis 27: Seine Kranken- und Pflegeversicherung zahlt er selbst, einen Zuschuss rechnet Haben nicht.

Die Identifikation läuft über die Steuer-ID; die eTIN gibt es seit 2023 nicht mehr (§ 41b Abs. 2 EStG). Als Personalnummer steht die Personalnummer aus Haben auf der Bescheinigung.

Hat ein anderes Programm einen Teil des Jahres abgerechnet, kommen die [Werte seit Jahresbeginn](lohn-umstieg.md#werte-seit-jahresbeginn) dazu; an der Karte steht, bis zu welchem Monat.

**Wann sie fertig ist:** Für jeden Monat der Beschäftigung im Jahr braucht es eine festgeschriebene Abrechnung, bearbeitbare Entwürfe dürfen keine mehr offen sein, und das Lohnkonto muss abgeschlossen sein: nach dem 31. Dezember oder nach dem Austritt. Bis dahin steht der Grund an der Karte des Mitarbeiters.

| Stand | Bedeutung |
| --- | --- |
| keine Bescheinigung | Nur [pauschal besteuert](lohn-minijob.md#minijob-versteuern), etwa im Minijob mit Pauschsteuer: pauschal besteuerter Arbeitslohn wird nicht bescheinigt (§ 41b Abs. 6 EStG) |
| noch nicht fertig | Lohnkonto noch nicht abgeschlossen, ein Monat ohne festgeschriebene Abrechnung oder ein bearbeitbarer Entwurf |
| nicht unterstützt | Ein Fall, den Haben nicht sicher bescheinigt, siehe unten |
| bereit zur Übermittlung | Die Werte stehen fest |
| übermittelt | Die zuletzt übermittelte Bescheinigung passt zu den Abrechnungen |
| Korrektur nötig | Seit der Übermittlung ergeben die Abrechnungen andere Werte, etwa nach einem Storno |
| storniert | Die zuletzt übermittelte Bescheinigung ist storniert; danach lässt sich eine neue übermitteln |

**Nicht unterstützt** sind außer dem, was Haben schon [bei der Abrechnung](lohn.md#was-haben-abrechnet) nicht rechnet:

- für 2025: Minijobs nach den ELStAM, privat oder freiwillig gesetzlich versicherte [Angestellte](lohn-angestellte.md), Faktor, Freibetrag und Hinzurechnungsbetrag,
- mehr als ein Wechsel zwischen Minijob mit Pauschsteuer und Lohnsteuer nach den ELStAM im selben Jahr,
- Lohn, der als sonstiger Bezug eines anderen Jahres gilt, wie [bei der Anmeldung](lohn-steueranmeldung.md#nicht-unterstützt).

Wechselt jemand im Jahr zwischen Minijob mit Pauschsteuer und Lohnsteuer nach den ELStAM, bescheinigt OpenBuch nur die Monate mit Lohnsteuer; der Minijob bleibt außen vor (§ 41b Abs. 6 EStG).

## Übermitteln

Für 2025 übermittelst du die Bescheinigung in Haben über ERiC. Ab 2026 gibst du sie in Mein ELSTER ab. Die Schnittstelle dafür liegt nicht im ERiC-Paket (ERiC-Entwicklerhandbuch, Kap. 9.8). Haben liefert die Werte:

1. In Mein ELSTER das Formular **Lohnsteuerbescheinigung (Neu / Korrektur) ab 2026** öffnen und die Werte von der Seite eintragen.
2. Absenden und aus der Bestätigung Tag und Transferticket notieren.
3. In Haben an der Karte des Mitarbeiters **Übermittlung vermerken** mit Tag und Transferticket. Haben hält fest, was es beim Vermerk hat: die Werte, die [Firmendaten](einrichtung-firmendaten.md#firmendaten) und die Angaben zur Person aus der letzten festgeschriebenen Abrechnung des Jahres.

    Prüfe vor dem Vermerk, ob das zu deinem Eintrag in Mein ELSTER passt; der Vermerk lässt sich danach nicht ändern.

## Ausdruck

**Entwurf des Ausdrucks (PDF)** zeigt die Werte vor der Übermittlung, quer mit „Entwurf“ beschriftet.

Nach der Übermittlung oder dem Vermerk gibst du dem Arbeitnehmer den **Ausdruck für den Arbeitnehmer** mit Tag der Übermittlung und Transferticket (§ 41b Abs. 1 Satz 3 EStG), auf Papier oder unter [Meine Unterlagen](meine-unterlagen.md).

**Alle Ausdrucke in einer Datei (PDF)** steht über den Karten, sobald zwei Bescheinigungen des Jahres übermittelt sind. Entwürfe sind nicht dabei.

Die Datei heißt `Lohnsteuerbescheinigung-<Jahr>-<Vorname>-<Nachname>-<Firma>.pdf`, mit den Namen von Person und Firma, die auch im Ausdruck stehen, selbst wenn eine davon inzwischen anders heißt; ein Entwurf endet auf `-Entwurf.pdf`, ohne die Firma.

## Korrektur und Storno

- **Korrektur:** Wird eine Abrechnung des Jahres nach der Übermittlung storniert und neu festgeschrieben, steht die Bescheinigung auf „Korrektur nötig“.

    Nach Ablauf der Frist ist eine Korrektur nur für falsch übermittelte Daten gedacht. Den Lohnsteuerabzug selbst darf der Arbeitgeber nach der Übermittlung nicht mehr ändern (§ 41c Abs. 3 Satz 1 EStG).
- **Stornierung:** für Bescheinigungen, die nie hätten übermittelt werden dürfen, etwa für den falschen Arbeitnehmer (§ 93c Abs. 3 AO).

Hast du die Bescheinigung über Haben gesendet, sendest du auch die Korrektur oder Stornierung direkt in Haben. Hast du sie in Mein ELSTER abgegeben, korrigierst oder stornierst du sie dort und vermerkst in Haben den Tag und das Transferticket.

Eine Korrektur und eine neue Bescheinigung nach einem Storno halten die Angaben fest wie der erste Vermerk, ein Storno die der stornierten Bescheinigung.

Jede Übermittlung, jeder Vermerk und jede Prüfung steht im Verlauf der Karte. Die Einträge lassen sich nicht ändern oder löschen und stehen im Änderungsprotokoll.

In den [Fristen](fristen.md) steht die Lohnsteuerbescheinigung je Jahr, bis für jeden Arbeitnehmer eine passende übermittelt oder sie storniert ist.

Das Finanzamt, an das die Lohnsteuer abgeführt wird, steht auf der Bescheinigung; Haben nimmt es mit der Steuernummer aus den [Firmendaten](einrichtung-firmendaten.md#firmendaten). Meldest du die Lohnsteuer unter einer [eigenen Steuernummer](lohn-betrieb.md) an, steht diese darauf; gehört sie zu einem anderen Finanzamt, nennt Haben dessen Nummer statt des Namens.
