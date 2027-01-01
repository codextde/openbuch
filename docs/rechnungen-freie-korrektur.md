---
title: "Freie Korrektur: Bonus, Rabatt und alte Rechnungen"
description: >-
  Dem Kunden einen Jahresbonus oder nachträglichen Rabatt gutschreiben oder eine Rechnung aus einem früheren Programm korrigieren, mit E-Rechnung
  und richtiger Umsatzsteuer.
---

# Freie Korrektur

Eine Rechnung aus OpenBuch korrigierst du [an der Rechnung selbst](rechnungen-korrigieren.md). Für alles andere gibt es unter **Rechnungen** die **Freie Korrektur**: Jahresbonus, nachträglicher Rabatt über mehrere Rechnungen oder eine Rechnung aus deinem früheren Programm.

1. Wähle den Kunden und trag die Beträge ohne Minus ein, je Steuersatz eine Zeile. Liegen die Leistungen im 2. Halbjahr 2020, stehen auch [16 % und 5 %](umsatzsteuer-kennzahlen.md#umsätze-zu-16--und-5--kz-35-und-36) zur Wahl.
2. Nenne unter **Betrifft die Rechnungen** Nummer und Datum oder trag den Zeitraum der Leistungen ein. Eines von beiden ist Pflicht.

    Steht eine der Rechnungen in OpenBuch, lehnt das Formular sie ab und verlinkt sie: Dort kennt OpenBuch Betrag und Steuersatz und korrigiert nie mehr als berechnet.
3. **Entwurf anlegen** und festschreiben. Der Beleg heißt Rechnungskorrektur und bekommt eine eigene Nummer aus dem Kreis der Rechnungen.

> [!IMPORTANT]
> Der Kunde muss erkennen, welche Rechnungen gemindert sind ([§ 31 Abs. 5 UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html)). Bei einem vorher vereinbarten Bonus reicht der Zeitraum, wenn der Beleg zeigt, wie sich der Betrag auf die Steuersätze verteilt ([Abschnitt 17.1 Abs. 3a UStAE](https://ao.bundesfinanzministerium.de/usth/2023/A-Umsatzsteuergesetz/V-Besteuerung/Paragraf-17/ae-17-1.html)). War auf der alten Rechnung etwas falsch, nenne immer Nummer und Datum.

Über die [REST-API](api-stornieren.md#freie-korrektur) legt ein Programm sie mit denselben Regeln an.

## Wie sie gebucht wird

Der Kunde hat danach ein Guthaben. Es bleibt offen, bis du es auszahlst oder [verrechnest](rechnungen-zahlung-erfassen.md#guthaben-verrechnen). Erst dann sinkt die Umsatzsteuer, bei Soll wie bei Ist ([Abschnitt 17.1 Abs. 2 Satz 3 UStAE](https://ao.bundesfinanzministerium.de/usth/2023/A-Umsatzsteuergesetz/V-Besteuerung/Paragraf-17/ae-17-1.html)).

Bei Bauleistungen nach § 13b, Leistungen an Unternehmer in der EU, innergemeinschaftlichen Lieferungen und Ausfuhren schuldest du keine Umsatzsteuer; dort mindert die Korrektur die Voranmeldung für den Monat ihres Datums.

In der E-Rechnung ist sie eine Gutschrift (Code 381) und nennt die Rechnungen, wenn du sie einträgst.

## Grund

Bei jeder Korrektur und jedem Storno kannst du einen **Grund** wählen oder schreiben. Er steht auf der Seite des Belegs und im [Änderungsprotokoll](aenderungsprotokoll.md). Auf dem Beleg selbst steht er nur mit **Grund auf dem Beleg nennen**; übliche Gründe übersetzt OpenBuch auf einem englischen Beleg.

## Grenzen

- Andere Steuerbehandlungen, etwa steuerfrei oder Differenzbesteuerung, gehen nur an der Rechnung selbst.
- Brauchst du keinen Beleg für den Kunden, reicht eine [Einnahmenminderung](rechnungen-ohne-rechnung.md#einnahmenminderung).
- Kunde und Steuerbehandlung stehen im Entwurf fest. Sind sie falsch, lösch ihn und leg ihn neu an.
