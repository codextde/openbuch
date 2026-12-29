---
title: "Bank wechseln und Geld einzahlen"
description: >-
  Ein Konto bekommt eine neue IBAN und behält seine Umsätze; dazu die Liste, wer die neue IBAN braucht, mit E-Mail und Brief.
  Außerdem: per GiroCode auf ein eigenes Konto einzahlen und den Gesamtstand auswählen.
---

# Bank wechseln, einzahlen, Gesamtstand

## Bank wechseln

Ziehst du mit einem Konto zu einer anderen Bank um oder bekommt es nach einer Bankfusion eine neue IBAN, trägst du sie unter **Einstellungen › Bank** an der Zeile des Kontos mit **⋯ › Bank wechseln …** ein, sobald sie gilt.

- **Das Konto bleibt dasselbe.** Umsätze, Zuordnungen, Kontostand und Sachkonto ändern sich nicht. Die alte IBAN bleibt gespeichert.
- **Dateien und Abrufe** der alten Bank nimmt das Konto weiter an. Schon vorhandene Umsätze überspringt OpenBuch, auch wenn alte und neue Bank denselben Umsatz nennen.
- **Automatischer Abruf:** Verbinde das Konto danach unter **Einstellungen › Bank** bei der neuen Bank. OpenBuch erkennt es an der IBAN und beendet den Abruf über die alte.
- **Rechnungen:** Steht die alte IBAN in den Firmendaten, stellt OpenBuch sie auf Wunsch gleich mit um. Schon geschriebene Rechnungen bleiben, wie sie sind.

Hast du dich vertippt, nimmst du den letzten Wechsel mit **Wechsel zurücknehmen** zurück.

> Liegt eine Zeit lang auf beiden Konten Geld, leg das neue als eigenes Konto an und buche den Rest als [Geldtransit](bank-direkt-buchen.md) um. Das alte [legst du danach still](bank-konto-entfernen.md#konto-stilllegen). Sonst stimmt der Kontostand mit keinem der beiden Auszüge überein.

### Wer die neue IBAN braucht

Darunter steht, wer in den letzten 13 Monaten von dem Konto abgebucht oder darauf überwiesen hat. Eigene Überweisungen, Kartenzahlungen, Gebühren und deine eigenen Konten fehlen. Je Partner öffnet **E-Mail** dein Mailprogramm mit fertigem Text, **Brief** erzeugt ein Blatt zum Unterschreiben. Hak ab, wer Bescheid weiß. OpenBuch verschickt nichts selbst.

Dem Finanzamt meldest du die neue Bankverbindung unter **Steuern › Finanzamt**.

## Geld einzahlen

**Bank › ⋯ › IBAN und Einzahlen …** zeigt die IBAN des Kontos zum Kopieren. Mit Betrag und Verwendungszweck entsteht ein GiroCode: Scanne ihn mit der Banking-App des Kontos, von dem das Geld kommt, etwa für eine Privateinlage. Gebucht wird erst, wenn der Umsatz da ist.

## Gesamtstand

Unter **Bank › Alle Konten › ⋯ › Gesamtstand …** wählst du, welche Konten in der Summe zählen. Sie gilt für die Kachel **Alle Konten** und für die Übersicht. Ohne Haken gibt es keine Summe. Auf Buchungen und Auswertungen hat das keine Wirkung.
