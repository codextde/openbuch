---
title: "Unfallversicherung: Gefahrtarif und Lohnnachweis"
description: >-
  Gefahrtarifstellen der Berufsgenossenschaft anlegen, Personen zuordnen und den jährlichen Lohnnachweis mit
  Entgelt, Stunden und Zahl der Versicherten zum Abtippen ins SV-Meldeportal bekommen.
---

# Unfallversicherung

Die Berufsgenossenschaft berechnet ihren Beitrag aus den Löhnen des Jahres und der Gefahrklasse der Arbeit. Dafür gibst du bis zum 16. Februar einen **Lohnnachweis** ab: je Gefahrtarifstelle Entgelt, Arbeitsstunden und Zahl der Versicherten (§ 165 SGB VII, § 99 SGB IV). Dazu kommt für jede Person die UV-Jahresmeldung im [SV-Meldeportal](lohn-sv.md). Beides steht unter **Lohn › Unfallversicherung** fertig gerechnet.

!!! warning "OpenBuch sendet nichts"

    Übermitteln dürfen nur geprüfte Lohnprogramme und das SV-Meldeportal. Du überträgst die Werte dort in das Formular **UV-Lohnnachweis (an BG oder Unfallkasse)** und vermerkst die Abgabe in OpenBuch.

## Einrichten

1. Trag unter [Einstellungen › Lohn](lohn-betrieb.md) die Betriebsnummer der Berufsgenossenschaft und deine Unternehmensnummer ein. Beide stehen im Schreiben mit den Zugangsdaten. Die PIN daraus brauchst du nur im Portal, OpenBuch fragt nicht danach.
2. Leg unter **Lohn › Unfallversicherung** die Gefahrtarifstellen aus dem Veranlagungsbescheid an, mit dem Jahr, ab dem sie gelten.
3. Gibt es mehr als eine, teilst du jede Person auf, zum Beispiel 70 % Werkstatt und 30 % Büro. Die Aufteilung gilt ab einem Monat; ändert sich die Arbeit, legst du eine neue an.

Mit einer einzigen Tarifstelle zählen alle dazu, ohne dass du etwas zuordnest.

## Was gerechnet wird

- **Entgelt:** das Bruttoentgelt der Sozialversicherung aus den festgeschriebenen Abrechnungen, dazu steuerfreie Zuschläge für Nacht, Sonntag und Feiertag (§ 1 Abs. 2 SvEV). Minijobs und kurzfristige Beschäftigungen zählen mit, Gesellschafter-Geschäftsführer ohne Sozialversicherung nicht.
- **Höchstbetrag:** Je Person zählt das Entgelt bis zum Höchstjahresarbeitsverdienst des Trägers, auch wenn sie nur einen Teil des Jahres da war (§ 153 Abs. 2 SGB VII). Für 2026 und 2027 kennt OpenBuch die Beträge aller Träger; für andere Jahre trägst du ihn in den Einstellungen ein.
- **Rundung:** Entgelt je Person und Tarifstelle auf volle Euro, Stunden aufgerundet, wie es die DGUV vorgibt.
- **Stunden:** beim Stundenlohn die bezahlten, sonst die vereinbarte Arbeitszeit ohne Feiertage und Urlaub. Zählst du die geleisteten Stunden selbst, trägst du sie bei der Person ein; sie gehen vor.

Fehlt für einen Monat die Abrechnung oder für eine Person die Tarifstelle, zeigt der Nachweis keine Summe, sondern nennt, was fehlt.

## Sonderfälle

- **Wechsel des Programms im Jahr:** Das bisherige Programm gibt für seine Monate einen eigenen Lohnnachweis mit dem Grund UV06 ab. OpenBuch meldet nur die eigenen Monate, rechnet das frühere Entgelt aus dem [Umstieg](lohn-umstieg.md) aber auf den Höchstbetrag an.
- **Betriebsende, letzte Beschäftigung, Insolvenz:** Dann ist der Nachweis schon mit der nächsten Abrechnung fällig, spätestens nach sechs Wochen (§ 99 Abs. 4 SGB IV). Gibt es danach wieder Lohn, rechnet OpenBuch das ganze Jahr neu, nach einer Insolvenz in zwei Nachweisen; siehe [Lohn beenden oder umziehen](lohn-ende.md).
- **Landwirtschaftliche Berufsgenossenschaft (SVLFG) und Feuerwehr-Unfallkassen:** Sie nehmen am Lohnnachweis nicht teil. In der UV-Jahresmeldung für die SVLFG steht dann nur der Grund A08.
- **Mehrere Träger:** OpenBuch führt einen. Gehört ein Teil des Betriebs zu einem anderen, meldest du ihn von Hand.

## Belege

**PDF mit Werten je Person** und **CSV** zeigen, wie sich die Summen zusammensetzen. Die Aufzeichnungen dazu bewahrst du mindestens fünf Jahre auf (§ 165 Abs. 4 SGB VII). Den Beitrag selbst buchst du nach dem Bescheid als Beleg der Kategorie [Berufsgenossenschaft](belege-kategorien.md).

??? info "Quellen"

    - § 28a Abs. 2a, § 99 SGB IV: <https://www.gesetze-im-internet.de/sgb_4/__99.html>; §§ 153, 165 SGB VII: <https://www.gesetze-im-internet.de/sgb_7/__165.html>
    - DGUV, Verfahrensbeschreibung zum elektronischen Lohnnachweis 2.4 mit Anlagen 1, 7, 8 und 9, und Kurzanleitung zum SV-Meldeportal: <https://www.dguv.de/uv-meldeverfahren>
    - DGUV, JAV-Höchstgrenzen 2026 und 2027, Stand 8. Dezember 2026: <https://www.dguv.de/medien/inhalt/reha_leistung/geldleistung/rente/jav/jav-hoechstgrenzen-26_27_internet_stand-09-12-2026.pdf>
    - Gemeinsames Rundschreiben zum Meldeverfahren vom 17. Juni 2026, Abschnitt 1.1.7
