---
title: "Lohn abrechnen, festschreiben und stornieren"
description: >-
  Den Monat abrechnen, prüfen, zusammen festschreiben und stornieren, mit Entgeltabrechnung als PDF und Lohnkonto
  je Jahr.
---

# Monat abrechnen

Schon vor dem Abrechnen steht an jeder Person, was voraussichtlich brutto und netto herauskommt.

1. Monat und Jahr rechts im Kopf wählen (‹ und › blättern nach Monaten).
2. Den **Zahltag** eintragen.
3. **Monat abrechnen** klicken.

Für jeden Mitarbeiter, der im Monat beschäftigt ist, keine Abrechnung und keinen [Vermerk](lohn-mitarbeiter.md#kein-lohn-in-haben) hat, entsteht ein Entwurf. Ein geänderter Zahltag gilt auch für die Entwürfe des Monats, festgeschriebene Abrechnungen behalten ihren.

Wer sich nicht rechnen lässt, bekommt keinen Entwurf; der Grund steht an seinem Namen:

| Grund | Bedeutung |
| --- | --- |
| nicht hinterlegt | Für das Jahr fehlen die Werte der Sozialversicherung oder der Programmablaufplan, ohne dass das BMF eine Übergangsregel erlassen hat |
| nicht unterstützt | Ein Fall, den Haben [nicht unterstützt](lohn.md#was-haben-abrechnet), etwa ein Dienstwagen im Minijob |
| ungültig | Eine Angabe passt nicht, etwa ein Minijob über der Verdienstgrenze des jeweiligen Jahres oder ein Monat außerhalb der Beschäftigung |

Im Entwurf kannst du für diesen Monat ein anderes Entgelt eintragen und **Neu berechnen**. Mit [Dienstwagen](lohn-dienstwagen.md) ist das Entgelt der Barlohn; den Sachbezug rechnet Haben hinzu. Was sonst dazukommt, etwa Überstunden, Weihnachtsgeld oder ein Vorschuss, steht unter [Bezüge und Abzüge](lohn-bezuege.md).

Ein **Minijob** darf in einem Monat über der Grenze liegen, solange das Kalenderjahr voraussichtlich unter dem Zwölffachen bleibt (Geringfügigkeits-Richtlinien 2.2.1.2). OpenBuch rechnet das aus den abgerechneten Monaten, dem üblichen Lohn der übrigen und den Sonderzahlungen und sagt es an der Abrechnung. Darüber geht es nur mit einem unvorhergesehenen Grund, etwa einer Krankheitsvertretung, bis zum Doppelten der Grenze und höchstens zweimal in zwölf Monaten (§ 8 Abs. 1b SGB IV).

## Teilmonat

Beginnt oder endet die Beschäftigung im Monat, kürzt OpenBuch das Gehalt anteilig: nach Kalendertagen, nach Dreißigsteln oder nach Arbeitstagen, je nach der Einstellung [Teilmonat](lohn-betrieb.md). Steht im Vertrag etwas anderes, trägst du das Entgelt im Entwurf ein. Der Dienstwagen zählt auch im Teilmonat voll. Die Lohnsteuer rechnet nach Tagen (R 39b.5 Abs. 2 LStR), die Beiträge bis zur anteiligen Beitragsbemessungsgrenze.

Fällt der Lohn nur für einen Teil des Monats weg, etwa mit Krankengeld oder unbezahlt frei, trägst du das als [Anlass](lohn-sv.md#elternzeit-krankengeld-ausland) ein. OpenBuch kürzt dann Gehalt und Sozialversicherungstage; der Entwurf nennt beides. Die Lohnsteuer bleibt bei der Monatstabelle, weil das Arbeitsverhältnis weiterläuft.

Nicht gerechnet wird ein Teilmonat mit Hinzurechnungsbetrag und im Übergangsbereich einer mit Einmalzahlung.

## Einmalzahlungen

Weihnachtsgeld, Urlaubsgeld, Prämie, Tantieme oder Abfindung trägst du als [Bezug](lohn-bezuege.md) ein, nicht im Entgelt. OpenBuch rechnet sie nach eigenen Regeln:

- **Lohnsteuer** als sonstiger Bezug aus dem voraussichtlichen Jahresarbeitslohn (§ 39b Abs. 3 EStG).
- **Beiträge** bis zu den anteiligen Jahresgrenzen (§ 23a SGB IV), ohne die Umlagen U1 und U2.
- **Märzklausel:** Geht eine Zahlung von Januar bis März über die anteilige Grenze, gehört sie mit Grenzen und Sätzen des Vorjahres zum Dezember (§ 23a Abs. 4 SGB IV). Dafür braucht OpenBuch das ganze Vorjahr: als Abrechnungen oder als [Werte aus dem bisherigen Programm](lohn-umstieg.md). Hat die Person seitdem die Kasse gewechselt, stehen diese Beiträge im Nachweis und in der Überweisung der Kasse vom Dezember.
- **Ohne Beitragstage**, etwa in Elternzeit, gelten für die Beiträge Zusatzbeitrag und Pflegemerkmale des letzten Monats mit Beiträgen in diesem Jahr (§ 23a Abs. 2 SGB IV).
- **[Nach dem Austritt](#nach-dem-austritt)** geht nur noch Einmaliges.
- Eine **Abfindung** für den Verlust des Arbeitsplatzes ist beitragsfrei. Die Fünftelregelung gibt es seit 2025 nur noch in der Steuererklärung. Im Minijob versteuert OpenBuch sie nach den Steuermerkmalen aus den Stammdaten, denn die Pauschsteuer gilt nur für beitragspflichtigen Lohn (R 40a.2 LStR); eine [Lohnsteuerbescheinigung](lohn-bescheinigung.md) gibt es dann auch.

Dafür müssen alle Monate seit Januar oder dem Eintritt festgeschrieben sein; für Monate aus einem anderen Programm trägst du die [Werte seit Jahresbeginn](lohn-umstieg.md#werte-seit-jahresbeginn) ein. Begann die Beschäftigung im laufenden Jahr, trägst du den Lohn früherer Arbeitgeber aus der Lohnsteuerbescheinigung ein, ohne früheren Arbeitgeber 0.

Nicht rechnet OpenBuch eine Einmalzahlung, die

- im Übergangsbereich unter die Märzklausel fällt,
- auf einen Wechsel der Beschäftigungsart oder einen Wiedereintritt im selben Jahr folgt,
- eine privat versicherte Person bekommt, deren Entgelt unter der Beitragsbemessungsgrenze der Krankenversicherung liegt,
- bis März nach einer kurzfristigen Beschäftigung gezahlt wird, die im Vorjahr endete.

In Elternzeit rechnet OpenBuch die Steuer auf Weihnachtsgeld mit dem vollen Gehalt für den Rest des Jahres; R 39b.6 Abs. 2 LStR ließe auch den tatsächlich erwarteten Lohn zu. Den Unterschied gleicht die Steuererklärung aus.

### Nach dem Austritt

Eine Prämie oder Urlaubsabgeltung nach dem letzten Arbeitstag trägst du als Bezug im Monat der Zahlung ein.

**Lohnsteuer:** Es gelten die [Steuermerkmale](lohn-elstam.md) am Ende des Monats der Zahlung. Dafür meldest du die Person noch einmal an; arbeitet sie schon woanders, ist es Klasse VI. Der Bezug fragt, was sie bis Dezember bei anderen verdient. Ohne Antwort rechnet OpenBuch im Jahr des Austritts ihren bisherigen Lohn aufs Jahr hoch (R 39b.6 Abs. 3 LStR). Trag 0 ein, wenn kein Lohn mehr kommt, etwa in der Rente. In einem späteren Jahr braucht es die Antwort.

| Zahlung | Beiträge |
| --- | --- |
| im Jahr des Austritts | bis zur anteiligen Jahresgrenze der Beschäftigung, mit Zusatzbeitrag und Pflegemerkmalen des letzten Arbeitsmonats (§ 23a Abs. 2 SGB IV) |
| im Jahr danach bis März | gehören zum letzten Monat der Beschäftigung, mit Sätzen und Grenzen des Vorjahres (§ 23a Abs. 4 SGB IV); du meldest sie mit Grund 54 |
| ab April oder noch später | keine: In dem Jahr gibt es keinen Abrechnungszeitraum mehr, dem die Zahlung gehört. Das Sozialversicherungsbrutto ist 0 €, nur im Lohnnachweis der [Unfallversicherung](lohn-unfallversicherung.md) steht sie |

Wurde die Person inzwischen wieder eingestellt, gehört die Zahlung zur neuen Beschäftigung.

## Prüfen und festschreiben

Der Entwurf zeigt Brutto, Steuern, den Anteil zur Sozialversicherung, Netto, Auszahlung und was der Arbeitgeber zusätzlich trägt; mit [Dienstwagen](lohn-dienstwagen.md) steht der Sachbezug zwischen Netto und Auszahlung als Abzug. **Entwurf ansehen (PDF)** zeigt die Entgeltabrechnung mit dem Vermerk „Entwurf“ im Kopf und groß und schräg über jeder Seite, wie bei [Rechnungsentwürfen](rechnungen-entwurf.md#entwurf-als-pdf).

Ändern sich danach die Stammdaten, rechnest du den Entwurf neu; ein Entwurf lässt sich nach einer Rückfrage auch löschen.

Die Karte **Prüfen und festschreiben** sieht vor dem Festschreiben den ganzen Monat durch und verlinkt jede Stelle:

- **Fehlt:** verhindert das Festschreiben, etwa eine fehlende Anschrift, Steuer-ID oder Krankenkasse, ein Entwurf, der älter ist als die Stammdaten, oder ein Fall, den Haben nicht rechnet. Auch ein Entwurf für einen Monat, der als extern abgerechnet oder ruhend vermerkt ist, wird nicht festgeschrieben.
- **Prüfen:** ein Lohn unter dem Mindestlohn (13,90 € ab 2026, 14,60 € ab 2027 je Stunde, gerechnet aus der Arbeitszeit der Woche mal 52 durch 12), ein Brutto oder Netto, das um mindestens 5 % vom Vormonat abweicht, und eine private Versicherung, deren Beiträge mit 0 € eingetragen sind.
- **Offen:** hat Zeit, etwa die Versicherungsnummer, die Arbeitszeit, die Betriebsnummer der Firma oder die monatliche Abfrage der [Steuermerkmale](lohn-elstam.md).

Darunter schreibst du alle Entwürfe zusammen fest. Scheitert einer, bleiben die anderen festgeschrieben, und der Grund steht da.

**Festschreiben** (mit einer Rückfrage im Dialog) setzt das PDF, speichert es mit der Abrechnung und sperrt beides. Haben lehnt das Festschreiben ab,

- solange Anschrift oder Steuer-ID fehlen, in Stufe C zusätzlich die Krankenkasse mit Betriebsnummer,
- solange du in Stufe C das [Gegenprüfen](lohn-angestellte.md#gegenprüfen) nicht bestätigt hast,
- wenn die Stammdaten seit dem Entwurf geändert sind,
- wenn die Rechnung jetzt ein anderes Ergebnis ergäbe, etwa weil sich das Bundesland in den Firmendaten geändert hat (Kirchensteuersatz, Pflegeversicherung in Sachsen), bei einer Einmalzahlung ein Monat davor oder weil Haben nach einem Update anders rechnet.

Im letzten Fall rechnest du den Entwurf neu. Eine fehlende Versicherungsnummer sperrt nicht, sie steht als Hinweis an der Abrechnung: Bei neuen Beschäftigten kommt sie oft erst später.

Mit dem Festschreiben bucht Haben die Abrechnung ins Journal (siehe [Buchung](lohn-buchung.md#buchung)). Lässt sie sich nicht buchen, etwa weil das Jahr abgeschlossen ist, bleibt sie ein Entwurf.

Festgeschriebene Abrechnungen sind wie Rechnungen und Buchungen in der Datenbank gesperrt und versiegelt; jede Änderung an Stammdaten, Lohnlauf und Abrechnung steht im Änderungsprotokoll (siehe [GoBD](buchhaltung-unveraenderbar.md)).

## Was danach ansteht

Sobald eine Abrechnung des Monats festgeschrieben ist, zeigt **Was jetzt ansteht** die Termine mit Betrag und Stand: Löhne überweisen, je Kasse den Beitragsnachweis und die Beiträge, neue Meldungen und die Lohnsteuer-Anmeldung.

## Storno und Korrektur

Eine festgeschriebene Abrechnung [korrigierst](lohn-korrektur.md) du mit **Korrigieren**: Du siehst den Unterschied vorher, und der nächste Lohn verrechnet ihn. Mit **Stornieren** gehst du die Schritte selbst. Haben

- hält das Storno mit Tag und Grund in einer eigenen, versiegelten Zeile fest und lässt die Abrechnung selbst unverändert,
- bucht gegen,
- legt einen neuen Entwurf für denselben Monat an, wenn sich der Lohn mit den Stammdaten des Monats berechnen lässt. Bezüge und Abzüge übernimmt er. Der neue Entwurf verweist auf die stornierte Abrechnung; gebucht wird er erst, wenn du ihn festschreibst.

## Entgeltabrechnung

Das PDF ist die Abrechnung in Textform nach § 108 Abs. 1 GewO und als Bescheinigung nach § 108 Abs. 3 Satz 1 GewO gekennzeichnet (§ 1 Abs. 4 EntgBV). Es enthält die Angaben aus § 1 der Entgeltbescheinigungsverordnung:

- Arbeitgeber, Beschäftigter mit Anschrift und Geburtsdatum, Versicherungsnummer, Beginn und im letzten Monat Ende der Beschäftigung, Abrechnungszeitraum mit Steuer- und SV-Tagen;
- Steuerklasse, Kinderfreibeträge, Kirchensteuermerkmal und Steuer-ID; Beitragsgruppenschlüssel, Einzugsstelle, Kennziffer der Pflegeversicherung;
- jeden Bezug mit Art und Wirkung auf Steuer-, SV- und Gesamtbrutto, die Bruttoentgelte und gesetzlichen Abzüge, laufend und einmalig getrennt, Netto und Auszahlungsbetrag;
- Sachbezüge wie den [Dienstwagen](lohn-dienstwagen.md) als Bezug und, weil sie nicht ausgezahlt werden, als Abzug zwischen Netto und Auszahlungsbetrag (§ 1 Abs. 2 Nr. 6 und 7 EntgBV);
- zur Information, was der Arbeitgeber zusätzlich trägt.

Rechnet Haben die Lohnsteuer eines Jahres [vorläufig](lohn.md#was-haben-abrechnet), steht das als Vermerk im PDF.

Das Kirchensteuermerkmal darf der Beschäftigte schwärzen (§ 2 Abs. 2 EntgBV).

Unter **Notiz auf der Abrechnung** schreibst du der Person am Entwurf eine Nachricht mit bis zu 250 Zeichen, etwa einen Dank oder was sich geändert hat. Sie steht unter dem Auszahlungsbetrag, gilt nur für diesen Monat und bleibt nach dem Festschreiben, wie sie ist.

Mit einem eigenen Zugang lädt sie der Mitarbeiter unter [Meine Unterlagen](meine-unterlagen.md) selbst herunter.

Die Datei heißt `Entgeltabrechnung-<Jahr>-<Monat>-<Nachname>-<Vorname>-<Firma>.pdf`, mit dem heutigen Namen aus den Firmendaten; ein Entwurf endet auf `-Entwurf.pdf`, ohne die Firma.

## Lohnkonto

Für jeden Mitarbeiter und jedes Jahr führt Haben das Lohnkonto (§ 41 Abs. 1 EStG) aus den festgeschriebenen Abrechnungen, als **PDF** oder **CSV** in der Mitarbeiterliste und auf der Seite des Mitarbeiters. Es enthält die Angaben nach § 4 LStDV:

- Name, Geburtstag, Wohnung;
- die Besteuerungsmerkmale mit Frei- und Hinzurechnungsbetrag, je Abrechnung, so ist eine Änderung im Jahr zu sehen;
- je Lohnzahlung Tag, Zeitraum, Arbeitslohn mit Einmalzahlung, den steuerfreien Zuschuss zur privaten Versicherung, Lohnsteuer, Soli, Kirchensteuer, pauschal besteuerte Bezüge mit Pauschsteuer und die Beiträge zur Sozialversicherung;
- Sachbezüge als „davon“ neben dem Bruttoarbeitslohn (§ 4 Abs. 2 Nr. 3 LStDV); der Rest ist Barlohn. Beim [Dienstwagen](lohn-dienstwagen.md) vermerken PDF und CSV, dass er laufend je Lohnzahlungszeitraum erfasst ist und welches Nutzungsentgelt abgezogen wurde. Einen Abgabeort nennt das Lohnkonto nicht.

Die Spalte der Arbeitgeberbeiträge enthält Anteile und Umlagen, die Pauschsteuer steht nur in ihrer eigenen Spalte. Ein Storno steht mit negativen Beträgen am Tag des Stornos.

Die Datei heißt `Lohnkonto-<Jahr>-<Nachname>-<Vorname>-<Firma>.pdf` bzw. `.csv`, mit dem heutigen Namen aus den Firmendaten.

Aufbewahren musst du das Lohnkonto bis zum Ablauf des sechsten Kalenderjahres nach der letzten Lohnzahlung (§ 41 Abs. 1 Satz 9 EStG); das PDF nennt das Datum.
