---
title: "Kontenplan und Salden je Kunde und Lieferant"
description: >-
  Alle Konten des Kontenrahmens mit Zweck, Umsatzsteuer und Zeile der EÜR oder Bilanz; Saldenliste der Debitoren und Kreditoren.
---

# Kontenplan und Salden je Kontakt

## Kontenplan

**Konten › Kontenplan** zeigt alle Konten deines [Kontenrahmens](buchhaltung-kontenrahmen.md), auf die OpenBuch bucht, dazu deine [eigenen](buchhaltung-eigene-konten.md) und die aus einem Umzug bebuchten. Zu jedem Konto steht:

- wofür es da ist, ob es Ertrag, Aufwand oder Bestand ist und welche Umsatzsteuer darauf liegt,
- die Kategorie am Beleg, die darauf bucht,
- die Zeile der Anlage EÜR, bei Bilanzierung der Posten in Bilanz oder GuV.

Gesucht wird nach dem Anfang der Nummer oder nach Name, Zweck, Kategorie und Zeile. **Bebucht** und **Eigene** engen die Liste ein. Die Nummer eines bebuchten Kontos öffnet sein [Kontenblatt](buchhaltung-konten.md#kontenblatt). **CSV** und **PDF** enthalten die gezeigte Auswahl.

## Kunden und Lieferanten

Im Journal stehen alle Kunden zusammen auf Forderungen (1400 bzw. 1200) und alle Lieferanten auf Verbindlichkeiten (1600 bzw. 3300). **Konten › Kunden** und **Konten › Lieferanten** teilen diese Sammelkonten auf:

- **Konto** ist die Nummer des [DATEV-Personenkontos](exporte-personenkonten.md), solange es keines gibt die Kunden- oder Lieferantennummer.
- **Eröffnung** zählt alle früheren Jahre, auch bei EÜR: Eine offene Rechnung gilt über das Jahr hinaus.
- **Saldo** mit Plus heißt beim Kunden, dass er dir etwas schuldet, beim Lieferanten, dass du ihm etwas schuldest.
- **Heute offen** führt zu den [offenen Posten](auswertungen-posten-liste.md), der Name zum [Konto des Kontakts](kontakte-konto.md) mit jeder Rechnung und Zahlung.

„Ohne Kontakt“ sammelt Buchungen ohne Rechnung und Beleg, etwa von Hand oder die Eröffnung nach einem Umzug. Die Summe aller Zeilen ist der Saldo des Sammelkontos.
