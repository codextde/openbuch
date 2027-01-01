---
title: "Firmenkarten: Pleo verbinden"
description: >-
  Ausgaben, Guthaben und Belege von Pleo mit eigenem API-Schlüssel abrufen: Zugang, die Frage nach der Richtung der Beträge, Belege und Grenzen.
---

# Firmenkarten

OpenBuch holt, was das Guthaben deiner Firmenkarten bewegt, und auf Wunsch die Belege dazu. Der Zugang darf nur lesen. Einrichten, abrufen und entfernen geht wie bei jeder [Verbindung über die API](bank-verbindungen-api.md): **Einstellungen › Bank › Konten hinzufügen › Zahlungsdienstleister hinzufügen**.

> [!NOTE]
> Mit einem echten Konto lief dieser Abruf noch nicht. Fang klein an: [So gehst du vor](#der-erste-abruf).

## Pleo

1. Bei Pleo unter **Settings › API Keys** einen Schlüssel für deine Firma anlegen, mit den Rechten `accounting-entries:read` und `company-balance:read`. Fehlt der Menüpunkt, schaltet ihn der Support von Pleo frei.
2. In OpenBuch **Pleo** wählen, den Schlüssel eintragen und **Zugang prüfen**.
3. Bei **Belege** festlegen, ob sie mitkommen.

Der Schlüssel läuft bei Pleo an dem Tag ab, den du beim Anlegen wählst. Danach meldet der Abruf einen abgelehnten Zugang, und du trägst unter **Bearbeiten** einen neuen ein.

### Was ins Konto kommt

- **Käufe** mit Händler, Notiz und dem Betrag in der Währung des Kaufs, am Tag der Abrechnung. Vorgemerktes kommt, sobald es abgeschlossen ist.
- **Erstattungen und Rückbelastungen**, erstattete Auslagen, bezahlte Rechnungen, Cashback, die Rechnung von Pleo selbst und die Kosten des Überziehungsrahmens.
- **Aufladungen und Auszahlungen.** Am Bankkonto schlägt OpenBuch dafür den Geldtransit zum Konto Pleo vor.

Auslagen, Kilometergeld und Tagespauschalen bewegen das Guthaben erst mit ihrer Erstattung und stehen vorher nicht im Konto. Buchungen in anderer Währung als Euro und Arten, die OpenBuch nicht kennt, nennt der Abruf, übernimmt sie aber nicht.

### Belege

Nach den Umsätzen holt OpenBuch die Dateien, die seit dem letzten Abruf bei Pleo dazukamen, und legt sie unter [Belege](belege.md) zum Prüfen ab.

- **Mit Umsatz verbunden:** **Buchen und zuordnen** am Beleg erledigt beides. Belege zu Auslagen kommen ohne Umsatz.
- **Nichts doppelt:** Jede Datei kommt einmal. Liegt dieselbe schon in OpenBuch, entsteht kein zweiter Beleg, und eine gelöschte kommt nicht wieder.
- **Ersatzbeleg:** Schreibt Pleo für einen verlorenen Beleg einen Ersatz, bucht OpenBuch ihn ohne Vorsteuer.
- **E-Rechnungen** kommen als XML, wie sie hochgeladen wurden.
- Ein Abruf holt höchstens 100 Dateien, den Rest der nächste.

## Der erste Abruf

Der Anbieter beschreibt nicht, ob eine Ausgabe mit oder ohne Minus kommt. OpenBuch rät das nicht: Beim ersten Abruf zeigt es deine neuesten Buchungen mit **Geld raus** oder **Geld rein** und fragt, ob das stimmt. Bis zu deiner Antwort kommt kein Umsatz ins Konto.

1. Fang beim ersten Tag mit der letzten Woche an.
2. Vergleiche die gezeigten Buchungen mit dem Anbieter: Ein Kauf ist **Geld raus**, eine Erstattung und eine Aufladung sind **Geld rein**.
3. Stimmt alles, wähle **Richtung stimmt**, sonst **Es ist andersherum**. Übernommene Umsätze lassen sich später nicht mehr drehen.
4. Vergleiche den Saldo des Kontos mit dem Guthaben beim Anbieter. Beide stehen auch an der Verbindung unter **Bearbeiten**. Den Anfangsbestand hat OpenBuch aus dem Guthaben und den Umsätzen errechnet; ändern kannst du ihn am [Konto](bank-konten.md).
5. Soll es weiter zurückgehen, wähle unter **Bearbeiten** einen früheren ersten Tag und pass den Anfangsbestand an.

Danach prüft OpenBuch jeden Abruf gegen zwei Angaben: die Art der Buchung (eine Aufladung kann nicht hinausgehen) und die Veränderung des Guthabens. Spricht eine davon gegen deine Antwort, übernimmt es nichts und fragt noch einmal.

[Zurück zu den Zahlungsdienstleistern](bank-zahlungsdienstleister.md)
