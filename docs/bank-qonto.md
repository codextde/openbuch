---
title: "Qonto verbinden: Belege und Umsätze"
description: >-
  Belege, die du bei Qonto an Zahlungen hängst, landen stündlich in OpenBuch, verbunden mit ihrem Umsatz. Auf Wunsch kommen auch die Umsätze über die API.
---

# Qonto

OpenBuch holt die Dateien, die du in der Qonto-App an Ausgaben hängst, als Belege zum Prüfen. Auf Wunsch kommen über denselben Schlüssel auch die Umsätze.

## Verbinden

1. In der Qonto-App unter **Integrationen und Partnerschaften › API-Schlüssel** einen geheimen Schlüssel erzeugen. Daneben steht der **Login**, etwa `firma-1234`.
2. In OpenBuch **Einstellungen › Bank › Konten hinzufügen › Bank hinzufügen › Qonto** wählen und beides eintragen.
3. Wählen, was kommt: **Belege abrufen**, **Umsätze abrufen** oder beides, dazu den ersten Tag und ob stündlich oder täglich.

Der Schlüssel darf nur lesen, keine Zahlungen auslösen. OpenBuch legt ihn verschlüsselt ab.

## Belege

- **Was kommt:** Dateien an gebuchten Ausgaben ab dem gewählten Tag. Eine Datei, die du erst Wochen später anhängst, kommt mit dem nächsten Abruf.
- **Mit Umsatz verbunden:** Kennt OpenBuch den Umsatz, erledigt **Buchen und zuordnen** am Beleg beides. Das geht auch, wenn die Umsätze über Enable Banking, FinTS oder eine Datei kommen und Tag und Betrag eindeutig passen.
- **Nichts doppelt:** Jede Datei kommt einmal. Liegt dieselbe Datei schon in OpenBuch, entsteht kein zweiter Beleg, und eine gelöschte kommt nicht wieder.
- **Dateien an Eingängen** bleiben bei Qonto, dort hängen meist deine eigenen Rechnungen.

Gebucht wird nichts von selbst: Die Belege stehen unter [Belege](belege.md) zum Prüfen.

## Umsätze

Ein Konto bekommt seine Umsätze nur auf einem Weg. Schaltest du **Umsätze abrufen** ein, ruft OpenBuch das Konto nicht mehr über Enable Banking, FinTS oder Vivid ab, und Dateien nimmt es dafür nicht mehr an. Verbindest du es später auf einem dieser Wege, liefert Qonto nur noch Belege. Dasselbe gilt für ein Konto, das zu einer anderen Bank gezogen ist, sobald die neue Bank verbunden ist.

Beim ersten Abruf beginnen die Umsätze am gewählten Tag, frühestens nach dem letzten, den OpenBuch schon aus einer Datei kennt. Konten in anderer Währung lässt OpenBuch aus.

## Trennen

Unter **Einstellungen › Bank** führt **Öffnen** bei Qonto zur Verbindung mit letztem Abruf, den zuletzt geholten Belegen, **Jetzt abrufen** und **Trennen**. Umsätze und Belege bleiben. Lösch den Schlüssel danach auch bei Qonto.

## Finom und Holvi

Diese beiden bindet OpenBuch nicht direkt an:

- **Finom** beschreibt öffentlich nur eine Schnittstelle zum Schreiben von Rechnungen, keine für Belege.
- **Holvi** gibt seine Schnittstelle nur Partnern.

Die Umsätze kommen über den [Kontoabruf](bank-abruf.md) oder als [Datei](bank-import.md). Mit Holvi Pro lädst du den elektronischen Kontoauszug herunter: Die Datei im Format [CAMT.052](bank-import.md#camt052-bericht-über-den-laufenden-tag) importierst du am Konto über **Datei importieren**. Mit einer echten Datei von Holvi ist das noch nicht erprobt; vergleiche nach dem ersten Import Umsätze und Kontostand.

Belege schickst du an das [E-Mail-Postfach für Belege](belege-email.md) oder über die [REST-API](api.md).
