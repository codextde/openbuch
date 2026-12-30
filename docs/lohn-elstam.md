---
title: "Steuermerkmale (ELStAM) anmelden und abfragen"
description: >-
  Mitarbeiter bei der ELStAM-Datenbank an- und abmelden, abgerufene Steuerklassen ab ihrem Monat übernehmen,
  Änderungen jeden Monat abfragen und ohne Steuer-ID abrechnen.
---

# Steuermerkmale (ELStAM)

Steuerklasse, Faktor, Kinderfreibeträge, Kirchensteuer und Freibeträge kommen vom Finanzamt. Der Arbeitgeber meldet jede Person bei der ELStAM-Datenbank an, ruft die Merkmale ab und wendet sie an (§ 39e Abs. 4 und 5 EStG). **Lohn › Steuermerkmale (ELStAM)** zeigt für jede Person, was zu tun ist.

> [!IMPORTANT]
> OpenBuch ruft die Merkmale nicht selbst ab und meldet niemanden an. Beides machst du in [Mein ELSTER](https://www.elster.de/eportal/formulare-leistungen/alleformulare/elstamag) mit dem Zertifikat der Firma. OpenBuch zeigt die Werte zum Eintragen und hält fest, wann du was erledigt hast.

## Anmelden

1. Trag die Steuer-ID in den [Stammdaten](lohn-mitarbeiter.md) ein.
2. **Anmelden** zeigt Steuernummer, Steuer-ID, Geburtsdatum, Beginn der Beschäftigung und Referenzdatum. Ein Klick kopiert den Wert.
3. Wähle, ob die Firma Haupt- oder Nebenarbeitgeber ist. Nebenarbeitgeber heißt Steuerklasse VI; auf Wunsch der Person fragt er dabei einen Freibetrag ab (§ 39a Abs. 1 Nr. 7 EStG).
4. Trag den Tag der Anmeldung ein.

Meldest du die Person später als sechs Wochen nach dem Referenzdatum an, gelten die Merkmale erst ab dem Tag der Anmeldung ([Fragen und Antworten für Arbeitgeber](https://www.elster.de/elsterweb/attachments/elstam_(arbeitgeber)/FAQ-PDF_AG.pdf)). OpenBuch nennt den letzten Tag.

Im Minijob mit Pauschsteuer braucht es keine Anmeldung.

## Merkmale übernehmen

**Merkmale eintragen** übernimmt die Werte ab ihrem Monat in die Lohndaten. Entwürfe ab diesem Monat rechnet OpenBuch neu. Gelten sie rückwirkend, zählen sie ab ihrem Monat, auch wenn sie den heutigen Werten gleichen. Festgeschriebene Monate ändern sich nicht; sie stehen mit dem Unterschied unter [**Lohn › Korrekturen**](lohn-korrektur.md#mehrere-monate-neu-rechnen).

Zum Freibetrag und zum Hinzurechnungsbetrag gehört immer auch der Jahresbetrag, die [Lohnsteuerbescheinigung](lohn-bescheinigung.md) braucht ihn. Neben einem Faktor gibt es keinen Freibetrag (§ 39f Abs. 1 Satz 3 EStG).

Bei privat Versicherten liefern die ELStAM seit 2026 auch die Beiträge zur Kranken- und Pflegeversicherung (§ 39 Abs. 4 Nr. 4 EStG). Trag sie mit ein: den Basisbeitrag für die Lohnsteuer, die beiden Beiträge für den Zuschuss der Firma.

## Jeden Monat abfragen

Heirat, Geburt oder ein neuer Freibetrag ändern die Merkmale. Die Firma muss die Änderungen monatlich abfragen (§ 39e Abs. 5 Satz 3 EStG). Ist der laufende Monat offen, steht das auf der Seite und unter **Prüfen und festschreiben**. Es sperrt nichts.

## Ohne Steuer-ID

Fehlt die Steuer-ID, wählst du in den Stammdaten, wie OpenBuch bis dahin rechnet (§ 39c Abs. 1 EStG):

| Wahl | Wann | Folge |
| --- | --- | --- |
| nach Steuerklasse VI | Die Person nennt die Steuer-ID schuldhaft nicht | Höchste Steuer, ohne Frist |
| nach den voraussichtlichen Merkmalen | Die Steuer-ID fehlt ohne ihr Verschulden, etwa nach dem Zuzug aus dem Ausland | Höchstens drei Kalendermonate ab Eintritt, danach nur noch Klasse VI, auch rückwirkend |

Ohne Wahl lässt sich die Abrechnung nicht festschreiben. Sobald die Merkmale abgerufen sind, trägst du sie ab ihrem Monat ein und rechnest die festgeschriebenen Monate neu.

## Abmelden

Endet die Beschäftigung oder wechselt die Person in einen Minijob mit Pauschsteuer, steht sie auf „Abzumelden“. Melde sie nach der letzten Abrechnung ab, sonst bekommt der nächste Arbeitgeber nur Steuerklasse VI.

## Testlauf

**Testlauf** baut die amtliche Nachricht mit den Angaben der Person und lässt eine Simulation im selben Server antworten. So fällt eine falsche Steuer-ID oder Steuernummer auf, bevor du dich in Mein ELSTER anmeldest. Die Nachricht trägt den amtlichen Testmerker, wird nicht gesendet und nicht gespeichert; die Merkmale in der Antwort sind erfunden.

## Nicht unterstützt

- Das Merkmal des Ehegatten zur Kirchensteuer: Den Halbteilungsgrundsatz bei konfessionsverschiedener Ehe rechnet OpenBuch nicht, die ganze Kirchensteuer geht an die Kirche der Person.
- Lohnsteuer nach einem Doppelbesteuerungsabkommen, die Pauschalen von 20 % und 25 % für Aushilfen und der Freibetrag der Aktivrente.
