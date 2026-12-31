---
title: "Folgeseiten, Spalten und Schriftgrößen auf Rechnungen"
description: >-
  Kopfzeile und Übertrag auf Folgeseiten, Seitenzahl, Spalten der Positionen umbenennen und ordnen, Schriftgrößen
  und die Stelle der Anschrift einstellen.
---

# Folgeseiten, Spalten und Schriftgrößen

Unter **Einstellungen › Beleggestaltung › Folgeseiten, Spalten und Schriftgrößen** oder über das Zahnrad in der [Vorschau](rechnungen-entwurf.md#vorschau), die jede Änderung sofort zeigt. Änderungen gelten für das, was ab dann erzeugt wird, für alle Belegarten und alle eingebauten Layouts; schon festgeschriebene PDFs bleiben unverändert.

## Folgeseiten

| Einstellung | Bedeutung |
| --- | --- |
| Belegart, Nummer und Kunde oben auf jeder Folgeseite | Etwa „Rechnung 2026-034 · Beispiel GmbH“, damit ein loses Blatt zuzuordnen ist |
| Übertrag | Gehen die Positionen auf der nächsten Seite weiter, steht die Summe bis dahin unten auf der Seite und oben auf der nächsten |
| Eine Position nicht auf zwei Seiten verteilen | Passt eine Position mit ihrer Beschreibung nicht mehr auf die Seite, beginnt sie auf der nächsten. Ist sie höher als etwa 12 cm, bricht sie um |
| Seitenzahl | **Rechts**, **Mitte** oder **Ohne**; sie steht nur auf Belegen mit mehr als einer Seite |

Bei einer neuen Installation ist alles an, die Seitenzahl steht rechts. Gab es vor dem Update auf diese Fassung schon Belege, bleiben die ersten drei aus, bis du sie einschaltest, damit sich deren Umbruch nicht von selbst ändert. Der Übertrag zählt die Beträge der Positionen auch dann richtig, wenn du eine Spalte ausblendest oder eine Position keinen Preis zeigt. Alternative und optionale Positionen eines Angebots zählen nicht mit, ein Lieferschein ohne Preise hat keinen Übertrag.

## Spalten der Positionen

- **Name:** Trag neben der Spalte einen eigenen ein, etwa „Leistung“ statt „Beschreibung“, bis 24 Zeichen. Leer gilt der übliche. Eigene Namen stehen nur auf deutschen Belegen; bei Bruttopreisen heißt der Betrag weiter „Brutto“.
- **Reihenfolge:** Die Pfeile schieben eine Spalte auf dem Blatt nach links oder rechts. „Pos.“ bleibt ganz links und der Betrag ganz rechts, weil Zwischensummen und Übertrag darunter stehen.
- **Einzelpreis zeigen:** Ausgeschaltet stehen auf dem Blatt nur Menge und Betrag. Die E-Rechnung nennt den Einzelpreis weiter, sie braucht ihn.
- **GTIN zeigen:** Spalte mit der GTIN (EAN) aus dem [Artikel](artikel.md), sobald eine Position auf der Rechnung eine hat. Angebote, Auftragsbestätigungen und Lieferscheine führen keine GTIN.
- **Rabatt in eigener Spalte:** Sonst steht der Rabatt einer Position unter ihrer Bezeichnung.
- **Platz für die Beschreibung:** Sie ist immer mindestens 45 mm breit. Wird es enger, rücken GTIN, Artikelnummer und Rabatt in dieser Reihenfolge aus ihrer Spalte in die Beschreibung.

Ob Artikelnummer und USt eine Spalte bekommen, stellst du unter [Logo und Blatt](beleggestaltung-logo.md#logo-und-blatt) ein.

## Schriftgrößen

Text, Überschrift, Tabelle und Summen lassen sich einzeln auf 80 bis 130 % der Größe im Layout stellen und auf **Normal** oder **Halbfett**. Die Schrift selbst wählst du unter [Logo und Blatt](beleggestaltung-logo.md#logo-und-blatt). Die Fußzeile und die Anschrift behalten ihre Größe.

## Anschrift

**Von links** und **Von oben** verschieben die Anschrift in ganzen Millimetern, wenn das Fenster deiner Umschläge anders sitzt; leer sind es 25 mm und 45 mm nach DIN 5008, Form B. Passt die Anschrift damit nicht mehr ganz in ein solches Fenster, steht ein Hinweis darunter. Speichern geht trotzdem.

## Eigene Layouts

Ein [eigenes Layout](belegvorlagen-hochladen.md) bekommt alle diese Angaben über den [Feldvertrag](belegvorlagen-felder.md#einstellungen-der-gestaltung) und richtet sich danach, soweit es sie liest. Die Vorlagen aus **Eingebautes Layout herunterladen** tun das schon.
