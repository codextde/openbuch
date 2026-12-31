---
title: "Krankenkassen: Zusatzbeitrag, Umlagen und Beitragsschätzung"
description: >-
  Krankenkassen einmal mit Zusatzbeitrag, U1-Tarifen und U2 anlegen, neue Sätze ab einem Monat eintragen und
  wissen, ob dein Betrieb am U1-Verfahren teilnimmt.
---

# Krankenkassen

**Personal › Lohn › Krankenkassen** hält jede Kasse einmal, mit ihren Sätzen je Monat. Ändert eine Kasse ihren Zusatzbeitrag, trägst du ihn dort einmal ein, und er gilt für alle, die dort versichert sind.

- **Neue Kasse:** Sie entsteht auch von selbst, wenn du bei einer Person eine neue Betriebsnummer einträgst.
- **Neue Sätze ab** einem Monat: Zusatzbeitrag, die U1-Tarife der Kasse und dein gewählter, dazu U2. Frühere Monate rechnen weiter mit den Sätzen, die damals galten.
- **Zahlung:** SEPA-Lastschrift mit dem Tag des Mandats oder Überweisung mit der IBAN der Kasse.

## Sätze aus der Stammdatendatei

Zusatzbeitrag, alle U1-Tarife und U2 jeder Kasse stehen in der [Stammdatendatei](https://gkv-ag.de/beitragssaetze/stammdatendatei/) der Sozialversicherung (§ 98a SGB IV). Der GKV-Spitzenverband lässt sie von der ITSG kostenlos und ohne Anmeldung bereitstellen, jeden Tag aktuell.

**Datei laden und vergleichen** holt sie auf deinen Server, vergleicht deine Kassen über die Betriebsnummer und zeigt je Kasse alte und neue Sätze: für das laufende Jahr und was für später schon feststeht. Gespeichert wird erst mit **Ausgewählte Sätze übernehmen**. Kommt dein Server nicht ins Internet, lade die Datei unter [download.gkv-ag.de](https://download.gkv-ag.de/) herunter und nimm **Eigene Datei auswählen**.

- Dein U1-Tarif bleibt. Gibt es ihn nicht mehr, schlägt OpenBuch den allgemeinen Tarif der Kasse vor.
- Ist eine Kasse in einer anderen aufgegangen, steht die Nachfolgerin mit Betriebsnummer da; den Wechsel trägst du bei der Person ein.
- Festgeschriebene Monate ändern sich nie.
- Einen Download über 20 MB bricht OpenBuch ab. Eine Datei über 10 MB oder mit weit mehr Einträgen als die amtliche lehnt OpenBuch ab.

Die [Nutzungsbedingungen](https://download.gkv-ag.de/Hinweise) erlauben die Nutzung, aber keine Veröffentlichung der Daten. Deshalb liefert OpenBuch die Sätze nicht selbst mit. Von Hand eintragen kannst du sie weiterhin; die Kasse nennt sie auf ihrer Seite für Arbeitgeber.

**Zum Jahreswechsel** erinnern dich ab Dezember die [Fristen](fristen.md) und die [Checkliste](lohn-jahreswerte.md#checkliste-zum-jahreswechsel), bis jede Kasse deiner Leute Sätze für das neue Jahr hat. Bleiben sie gleich, übernimmst du sie trotzdem einmal: Damit steht fest, dass du geprüft hast.

Änderst du einen Satz für einen Monat, der schon festgeschrieben ist, steht an der Abrechnung, dass heute etwas anderes herauskäme.

## Umlagen U1 und U2

- **U2** (Mutterschaft) zahlt jeder Arbeitgeber.
- **U1** (Entgeltfortzahlung bei Krankheit) zahlen Arbeitgeber mit in der Regel höchstens 30 Beschäftigten (§ 1 Abs. 1 AAG). Maßgeblich ist das Vorjahr: Mindestens acht Monate lang darf die Zahl nicht über 30 gelegen haben, bei einem Betrieb ohne volles Vorjahr in mehr als der Hälfte seiner Monate (§ 3 Abs. 1 AAG).

Teilzeit zählt bis 10 Wochenstunden mit 0,25, bis 20 mit 0,5 und bis 30 mit 0,75. Auszubildende, Praktikanten und die Geschäftsführung einer GmbH zählen nicht mit. Schwerbehinderte Menschen auch nicht; dieses Merkmal kennt OpenBuch nicht und zählt sie mit.

OpenBuch rechnet das aus deinen Mitarbeitern vor. Du bestätigst die Teilnahme oder die Ausnahme je Jahr; das Ergebnis gilt, bis du es für ein späteres Jahr änderst.

Den **U1-Tarif** wählst du für ein ganzes Kalenderjahr. Eine höhere Erstattung kostet einen höheren Satz.

## Beitragsnachweis vor der Abrechnung

Beiträge sind am drittletzten Bankarbeitstag in voraussichtlicher Höhe fällig, auch wenn der Lohn noch nicht feststeht (§ 23 Abs. 1 Satz 2 SGB IV). Solange ein Monat nicht festgeschrieben ist, schätzt OpenBuch die Beiträge je Person aus

1. dem Entwurf,
2. sonst den Lohndaten des Monats,
3. sonst der letzten Abrechnung ohne Einmalzahlung, höchstens sechs Monate alt.

Wer den ganzen Monat ohne Lohn fehlt, etwa in Elternzeit, zählt nicht mit. Der Nachweis sagt, für wen geschätzt ist und woraus.

Weicht die festgeschriebene Abrechnung vom abgegebenen Nachweis ab, steckt der **Unterschied** im nächsten Nachweis, je Beitragsgruppe. Überzahltes zieht OpenBuch dort ab. Voraussetzung ist, dass du die Abgabe [vermerkt](lohn-sv.md#abgabe-vermerken) hast und alle Personen der abgegebenen Monate festgeschrieben sind; so lange nennt der Nachweis die offenen Monate und enthält keinen Unterschied. Du kannst stattdessen den alten Nachweis stornieren und neu abgeben.
