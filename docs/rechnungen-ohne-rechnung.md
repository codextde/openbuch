---
title: "Einnahme ohne Rechnung und Einnahmenminderung"
description: >-
  Tageseinnahmen, Plattform-Abrechnungen, Boni und Rückzahlungen erfassen, die nicht aus einer Rechnung in OpenBuch kommen,
  und Zahlungen buchen, die privat ankamen.
---

# Einnahme ohne Rechnung

Nicht zu jeder Einnahme gehört eine Rechnung aus OpenBuch: Verkäufe auf dem Markt, die Abrechnung einer Plattform oder Ware statt Geld. Unter **Rechnungen** erfasst du sie mit **Einnahme erfassen** als offenen Posten wie eine [Rechnung aus einem Fremdsystem](rechnungen.md#rechnungen-aus-einem-fremdsystem), einmalig oder [wiederkehrend](#wiederkehrende-einnahmen).

- **Kunde:** ein Kontakt, oder leer für den [Sammelkontakt](rechnungen.md#sammelkontakt-für-privatkunden) „Diverse Kunden“.
- **Betrag:** brutto, je Satz ein Feld. OpenBuch rechnet Netto und Umsatzsteuer aus.
- **Umsatzsteuer:** 19 % und 7 %, steuerfrei (mit Vorschrift) oder nicht steuerbar. Verkäufe ins Ausland brauchen eine richtige Rechnung.
- **Nummer:** Trägst du keine ein, vergibt OpenBuch eine wie EIN-2026-0001.
- **Beleg:** ein PDF oder Foto. Ohne Datei schreibt OpenBuch einen Eigenbeleg.

Danach steht die Einnahme unter **Rechnungen** und wartet auf ihre Zahlung aus Bank, Kasse oder [privat](#privat-erhalten-oder-zurückgezahlt).

> Zuschüsse, Erstattungen und Zinsen gehören nicht hierher. Buch sie [direkt am Bankumsatz](bank.md#auf-eine-kategorie-buchen) oder in der [Kasse](kasse.md#bareinnahme-ohne-rechnung).

## Wiederkehrende Einnahmen

Kommt dasselbe Geld regelmäßig ohne eigene Rechnung, etwa die Miete aus einem Mietvertrag, wählst du unter **Wiederholen** ein Intervall, dazu den ersten Termin und auf Wunsch das Ende.

- **Zu jedem Termin** bucht OpenBuch eine Einnahme mit Nummer und Eigenbeleg, je Termin höchstens eine. Fällige Termine aus der Vergangenheit entstehen gleich beim Anlegen.
- **Wofür:** „Miete {zeitraum}“ wird zu „Miete Januar 2027“. Es gelten die [Platzhalter der Dauerbelege](belege-dauerbelege.md#platzhalter).
- **Verwalten:** Unter **Dauerbelege** stehen alle in der Karte **Wiederkehrende Einnahmen**. Im Menü **⋯** änderst, pausierst oder beendest du sie; eine Änderung gilt für künftige Termine.
- **Geht das Buchen nicht**, etwa weil der Zeitraum abgeschlossen ist oder die Grenze für Kleinunternehmer erreicht wird, hält die Einnahme an und nennt den Grund.

Verlangt dein Kunde eine Rechnung oder musst du eine schreiben (§ 14 Abs. 2 UStG), nimm eine [wiederkehrende Rechnung](rechnungen.md#wiederkehrende-rechnungen).

## Einnahmenminderung

Gibst du Geld zurück oder gewährst nachträglich einen Bonus, wählst du oben **Einnahmenminderung** und trägst den Betrag positiv ein.

- **Mit Rechnung:** Unter **Mindert** wählst du die Einnahme oder die übernommene Rechnung. Umsatzsteuer und Kunde kommen von dort, und sie sinkt höchstens auf 0. So geht auch die Korrektur eines anderen Programms, die keine E-Rechnung ist.
- **Ohne Rechnung:** Die Minderung steht für sich, etwa ein Jahresbonus. Die Umsatzsteuer sinkt erst mit der Rückzahlung (Abschn. 17.1 Abs. 2 UStAE).
- **Eigene Rechnungen** korrigierst du [an der Rechnung selbst](rechnungen-korrigieren.md).

## Privat erhalten oder zurückgezahlt

Kam das Geld zu einer Rechnung auf dein privates Konto oder bar zu dir, wählst du an der Rechnung unter **Zahlungen** **Privat erhalten**. Bei einer Gutschrift, die du aus eigener Tasche auszahlst, heißt der Knopf **Privat zurückgezahlt**.

- **Betrag:** auch ein Teil des offenen Betrags, nicht mehr.
- **Buchung:** Die Rechnung gilt als bezahlt, mit Umsatzsteuer und EÜR wie bei jeder Zahlung. Das Geld ist zugleich Privatentnahme oder Privateinlage, in GmbH und UG eine Bewegung auf dem Verrechnungskonto des Gesellschafters. In der GbR wählst du den Gesellschafter.
- **Rückgängig:** OpenBuch führt dafür das Konto „Privat (ohne Bankabruf)“ unter **Bank**. Dort hebst du die Zuordnung auf und stornierst den Umsatz.
- **Aus der Kasse ausgezahlt:** Buch die Auszahlung in der [Kasse](kasse.md) als **Entnahme** und hier als **Privat zurückgezahlt**. Beides zusammen gleicht sich privat aus.
