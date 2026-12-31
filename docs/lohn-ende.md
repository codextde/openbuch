---
title: Lohn beenden oder umziehen
description: Betrieb schließen, letzte Beschäftigung beenden, Insolvenz oder Wechsel des Lohnprogramms, mit allen letzten Meldungen
---

# Lohn beenden oder umziehen

Unter **Lohn › Lohn beenden oder umziehen** trägst du ein, dass OpenBuch bald keinen Lohn mehr abrechnet. OpenBuch erstellt daraus die Meldungen mit dem richtigen Grund und führt in einer Liste auf, was noch fehlt. Gesendet oder gekündigt wird nichts.

| Was passiert | Tag | Abmeldung der Beschäftigten | Lohnnachweis |
| --- | --- | --- | --- |
| Betrieb schließen | letzter Tag des Betriebs | 30, aus dem Austritt | UV05 |
| Letzte Beschäftigung endet, der Betrieb läuft weiter | letzter Tag der Beschäftigung | 30, aus dem Austritt | UV07 |
| Insolvenz | Tag der Eröffnung oder der Ablehnung mangels Masse | 33 und 13, wer weiterarbeitet; 71 und später 72, wer freigestellt ist | UV08 |
| Wechsel zu anderem Lohnprogramm oder Lohnbüro | erster Tag im neuen Programm | 36 | UV06 |

**Wieder Lohn nach dem Ende:** Stellst du im selben Jahr noch jemanden ein, gilt der vorzeitige Lohnnachweis nicht mehr. Du stornierst ihn sofort im SV-Meldeportal; OpenBuch macht daraus einen Nachweis für das ganze Jahr mit dem Grund UV01.

## Betrieb schließen

1. **Beschäftigungen beenden.** Sind Kündigungen oder Aufhebungsverträge unterschrieben, trägst du den letzten Tag für alle auf einmal ein. Ist ein späterer Monat schon festgeschrieben, lehnt OpenBuch das ab.
2. **Ende eintragen.** Das geht erst, wenn niemand mehr beschäftigt ist. Sonst nennt OpenBuch, wer fehlt.
3. **Liste abarbeiten.** Der Stand kommt aus deinen Abrechnungen und Vermerken. Was OpenBuch nicht wissen kann, steht als „Selbst prüfen“ da:
    - Der Bundesagentur meldest du das Ende des Betriebs unverzüglich (§ 18i Abs. 4 SGB IV), im SV-Meldeportal unter **Betriebsdatenpflege**. Danach ruht die Betriebsnummer.
    - Die Berufsgenossenschaft erfährt es von dir. Den Lohnnachweis gibst du mit der letzten Abrechnung ab, spätestens sechs Wochen nach dem Ende (§ 99 Abs. 4 SGB IV).
    - Dem Finanzamt teilst du mit, dass du niemanden mehr beschäftigst. Dann entfallen weitere Anmeldungen (§ 41a Abs. 1 Satz 4 EStG).

Die [Unterlagen für Prüfungen](lohn-pruefung.md) lädst du am besten gleich. Die Rentenversicherung prüft auch nach dem Ende.

## Insolvenz

Der Tag ist der, an dem das Gericht das Verfahren eröffnet oder mangels Masse ablehnt. Ab dann ist der Insolvenzverwalter für den Lohn zuständig, auch für Meldungen und Betriebsdaten.

- **Wer weiterarbeitet,** bekommt eine Abmeldung zum Tag davor und eine Anmeldung ab der Insolvenz.
- **Wer freigestellt ist,** wird zum Tag vor der Freistellung mit Grund 71 abgemeldet (§ 8a DEÜV). Der Lohn, der danach noch zusteht, steht beim Ende der Beschäftigung in einer Meldung mit Grund 72, zum Jahresende in einer mit Grund 70.
- **Fällt die Insolvenz mitten in den Monat,** musst du das Entgelt auf beide Meldungen aufteilen. OpenBuch lässt das Feld leer und sagt dir das.
- **Beitragsnachweise** für Freigestellte sind getrennt zu kennzeichnen. OpenBuch trennt sie nicht.
- **Lohnnachweis:** Läuft der Betrieb nach der Eröffnung weiter, vergibt die Berufsgenossenschaft eine neue Unternehmensnummer. Trag sie bei der Insolvenz ein. OpenBuch macht dann zwei Lohnnachweise: UV08 bis zum Tag vor der Eröffnung mit der alten Nummer und einen weiteren für die Zeit danach, dazu je Person zwei UV-Jahresmeldungen. Das Entgelt eines angebrochenen Monats teilst du selbst auf.
- **Mangels Masse abgelehnt:** Gibt es danach noch Lohn, stornierst du den Nachweis mit dem Grund UV08. OpenBuch meldet das ganze Jahr in einem.
- **Insolvenzgeld** berechnet OpenBuch nicht.

## Lohnprogramm wechseln

Der Wechsel beginnt am Ersten eines Monats. Ab diesem Monat erwartet OpenBuch weder Abrechnung noch Meldung. Hast du ihn hier schon festgeschrieben, stornierst du ihn zuerst.

Das neue Programm braucht Stammdaten und die Werte seit Januar. Sie liegen als Tabellen unter [Prüfungen](lohn-pruefung.md). Wechselst du zum Jahresanfang, sind die Jahreswerte abgeschlossen und nur die Stammdaten ziehen um.

Willst du OpenBuch ganz verlassen, holst du alles über das [Jahresarchiv](exporte-jahresarchiv.md). Danach lässt sich OpenBuch weiter zum Lesen nutzen, solange die Aufbewahrungsfristen laufen.

## Eintrag zurücknehmen

Mit **Zurücknehmen** verschwinden die Meldungen aus dem Eintrag. Eingetragene Austritte und festgeschriebene Abrechnungen bleiben. Was du schon abgegeben hast, stornierst du im SV-Meldeportal.
