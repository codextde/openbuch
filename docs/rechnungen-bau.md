---
title: "Rechnungen am Bau: Abschläge nach § 13b, Sicherheitseinbehalt, Freistellung"
description: >-
  Abschlags- und Schlussrechnung ohne Umsatzsteuer nach § 13b, aus der Auftragsbestätigung abrechnen, Sicherheitseinbehalt und Freistellungsbescheinigung.
---

# Rechnungen am Bau

Was beim Abrechnen von Bauleistungen dazukommt. Abschlags- und Schlussrechnung selbst erklärt [Abschläge und Vorauszahlung](rechnungen-abschlaege.md).

## Abschläge ohne Umsatzsteuer (§ 13b)

Ist dein Kunde selbst Bauunternehmer, schuldet er die Umsatzsteuer ([Bauleistung](rechnungen-steuerbehandlungen.md#bauleistung)). Wähle in der Abschlags- und in der Schlussrechnung **Umsatzsteuer** „Bauleistung im Inland“: Beide stehen ohne Umsatzsteuer da und tragen den Hinweis „Steuerschuldnerschaft des Leistungsempfängers“. Die Schlussrechnung zieht die Abschläge netto ab.

### Wann Kz 60 meldet

- **Gezahlter Abschlag:** mit der Zahlung, bei Teilzahlung anteilig ([§ 13b Abs. 4 Satz 2 UStG](https://www.gesetze-im-internet.de/ustg_1980/__13b.html)).
- **Rest:** mit der Schlussrechnung, spätestens im Monat nach der Leistung (§ 13b Abs. 2 UStG). Dazu gehört, was an den Abschlägen noch offen ist; spätere Zahlungen darauf melden nichts mehr.

Ob du nach vereinnahmten oder vereinbarten Entgelten versteuerst, ändert daran nichts.

## Aus der Auftragsbestätigung abrechnen

An der festgeschriebenen [Auftragsbestätigung](auftragsbestaetigungen.md#rechnungen-zur-auftragsbestätigung) stehen unter **Rechnungen** neben **Rechnung erstellen**:

- **Abschlagsrechnung:** nach der nächsten Zeile des Zahlungsplans aus dem Angebot oder mit einem eigenen Satz oder Betrag. Die Umsatzsteuer verteilt sich wie im Auftrag auf die Steuersätze.
- **Schlussrechnung:** alle Positionen der Bestätigung, abzüglich der festgeschriebenen Abschläge zu ihr.

Ein Auftrag wird nur auf einem Weg abgerechnet: Gibt es schon Rechnungen zum Angebot, sagt OpenBuch das, und umgekehrt.

## Sicherheitseinbehalt

Dein Kunde behält einen Teil der Rechnung für Mängel zurück, oft 5 % für fünf Jahre ([§ 634a Abs. 1 Nr. 2 BGB](https://www.gesetze-im-internet.de/bgb/__634a.html)) oder, wenn die VOB/B vereinbart ist, vier (§ 13 Abs. 4 Nr. 1 VOB/B). Das geht nur, wenn es so vereinbart ist.

Trag ihn in der Rechnung oder Schlussrechnung unter **Zahlung** bei **Sicherheitseinbehalt (Bau)** ein, als Satz oder Betrag, mit dem Tag, an dem er fällig wird. Der Satz rechnet auf die ganze Leistung samt Umsatzsteuer, auch wenn die Schlussrechnung Abschläge abzieht; nach § 13b auf den Nettobetrag.

- **Auf der Rechnung** stehen Einbehalt, sein Tag und **Jetzt zu zahlen**; der GiroCode trägt nur den Betrag, der jetzt zu zahlen ist. In der E-Rechnung steht beides bei den Zahlungsbedingungen, ihre Summen bleiben die der ganzen Rechnung.
- **Haben die Abschläge alles andere schon bezahlt**, bleibt nur der Einbehalt: Die Rechnung nennt dann seinen Tag statt eines Betrags, der jetzt zu zahlen ist, und trägt keinen GiroCode.
- **Online** zahlt der Kunde über den [Kundenlink](kundenportal-bezahlen.md) nur, was fällig ist; den Einbehalt führt die Seite für sich auf.
- **Offene Posten, Liquidität und Rechnungsliste** führen beide Teile mit ihrem eigenen Tag. Gemahnt und verzinst wird der Einbehalt erst, wenn er selbst überfällig ist, und die [Übersicht offener Rechnungen](rechnungen-raten.md#offene-rechnungen-senden) sagt deinem Kunden, welcher Teil später dran ist.
- **Fristen** nennt ihn im Jahr vor dem Tag, solange die Rechnung weder storniert noch ausgebucht ist.
- **Früher auszahlen lassen**, etwa gegen eine Bürgschaft: an der Rechnung **Jetzt fällig stellen**.

> [!IMPORTANT]
> Die Umsatzsteuer auf den Einbehalt entsteht mit der Rechnung in voller Höhe, bei Ist-Versteuerung mit der Zahlung. Nur in engen Grenzen lässt sie sich für einen Einbehalt von zwei bis fünf Jahren vorläufig berichtigen: wenn du nachweist, dass du keine Bürgschaft stellen konntest ([Abschnitt 17.1 Abs. 5 UStAE](https://ao.bundesfinanzministerium.de/usth/2023/A-Umsatzsteuergesetz/V-Besteuerung/Paragraf-17/ae-17-1.html)). OpenBuch rechnet das nicht; klär es mit der Steuerberatung.

## Freistellungsbescheinigung und Bauabzugsteuer

Ein Kunde, der Unternehmer ist, muss von deiner Rechnung über eine Bauleistung 15 % einbehalten und an dein Finanzamt zahlen ([§ 48 EStG](https://www.gesetze-im-internet.de/estg/__48.html)). Das entfällt, wenn du ihm eine gültige Freistellungsbescheinigung vorlegst ([§ 48b EStG](https://www.gesetze-im-internet.de/estg/__48b.html)) oder deine Rechnungen an ihn im Jahr 5.000 € nicht übersteigen, bei einem Vermieter ohne andere Umsätze 15.000 €.

1. Hinterleg die Bescheinigung unter **Einstellungen › Rechnungen** als PDF mit Nummer, Finanzamt und Gültigkeit.
2. Neue Rechnungen nennen sie dann von selbst und bekommen sie beim Festschreiben als Anhang. Abwählen lässt sie sich unter **Zahlung** in der Rechnung; ohne **Vorauswählen** wählst du sie dort an.
3. Vor dem Ablauf erinnert **Fristen**. Hinterleg die neue daneben.

Die Bescheinigung muss gelten, wenn der Kunde zahlt (§ 48 Abs. 2 Satz 1 EStG). Jede Rechnung nimmt die, die an ihrem Datum gilt, und dazu die vom Tag der Fälligkeit, wenn sie bis dahin wechselt. Gibt es für diesen Tag noch keine, warnt OpenBuch vor dem Festschreiben; schick dem Kunden die neue nach. Behält er trotzdem 15 % ein, trägst du sie mit [Zahlung erfassen](rechnungen-zahlung-erfassen.md#bauabzugsteuer) ein.

## Textbausteine

OpenBuch schreibt keine Vertragsklauseln auf Belege. Als [Textbaustein](rechnungen-texte.md) im Angebot oder in der Rechnung passen zum Beispiel:

- „Abschlagszahlungen berechnen wir nach dem Wert der erbrachten Leistungen (§ 632a BGB).“
- „Die Schlusszahlung wird mit Abnahme und prüffähiger Schlussrechnung fällig (§ 650g Abs. 4 BGB).“
- „Es gilt die VOB/B in der bei Vertragsschluss gültigen Fassung.“ Gegenüber Verbrauchern nur, wenn du ihnen den vollen Text gibst; im Zweifel frag einen Anwalt.

## Grenzen

- Abschlag und Schlussrechnung eines Auftrags brauchen dieselbe Umsatzsteuer. War der Kunde bei der Anzahlung noch kein Bauunternehmer, bei der Schlussrechnung aber schon, gilt für die Anzahlung weiter deine Steuerschuld ([Abschnitt 13b.12 Abs. 3 UStAE](https://ao.bundesfinanzministerium.de/usth/2023/A-Umsatzsteuergesetz/IV-Steuer-und-Vorsteuer/Paragraf-13b/ae-13b-12.html)). Diese Mischung lehnt OpenBuch ab; klär sie mit der Steuerberatung.
- Einen Sicherheitseinbehalt gibt es nur in Euro, mit Überweisung und ohne Skonto oder Factoring, und nicht neben einer Ratenzahlung.
- Behältst du selbst als Kunde 15 % von einer Baurechnung ein, meldest du sie in Mein ELSTER; OpenBuch erstellt die Anmeldung nicht.
