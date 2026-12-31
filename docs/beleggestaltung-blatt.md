---
title: "Folgeseiten, Spalten und Schriftgrößen auf Rechnungen"
description: >-
  Kopfzeile und Übertrag auf Folgeseiten, Seitenzahl, Spalten der Positionen umbenennen und ordnen, Schriftgrößen,
  Absenderzeile und Stelle der Anschrift einstellen.
---

# Folgeseiten, Spalten und Schriftgrößen

Unter **Einstellungen › Beleggestaltung › Folgeseiten, Spalten und Schriftgrößen** oder über das Zahnrad in der [Vorschau](rechnungen-entwurf.md#vorschau), die jede Änderung sofort zeigt. In den Einstellungen klappst du dafür **Vorschau** auf: Sie zeigt eine Beispielrechnung mit zwei Seiten samt den Änderungen, die du noch nicht gespeichert hast. **Zurücksetzen** neben einer Überschrift stellt nur diesen Abschnitt auf die Vorgaben, gespeichert wird auch das erst mit **Speichern**. Änderungen gelten für das, was ab dann erzeugt wird, für alle Belegarten und alle eingebauten Layouts; schon festgeschriebene PDFs bleiben unverändert.

## Folgeseiten

| Einstellung | Bedeutung |
| --- | --- |
| Belegart, Nummer und Kunde oben auf jeder Folgeseite | Etwa „Rechnung 2026-034 · Beispiel GmbH“, damit ein loses Blatt zuzuordnen ist. Sie bleibt 5 mm unter der Blattkante; bei wenig Rand oben steht sie links neben dem Übertrag und wird dafür gekürzt |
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
- **Platz für die Beschreibung:** Sie ist mindestens 45 mm breit, nur in einer vergrößerten Tabelle neben breiten Rändern bis zu 20 mm schmaler. Wird es enger, rücken GTIN, Artikelnummer und Rabatt in dieser Reihenfolge aus ihrer Spalte in die Beschreibung.

Ob Artikelnummer und USt eine Spalte bekommen, stellst du unter [Logo und Blatt](beleggestaltung-logo.md#logo-und-blatt) ein.

## Schriftgrößen

Jeder Teil des Blatts hat eine eigene Größe in Prozent der Größe im Layout und einen eigenen Schnitt, **Normal** oder **Halbfett**. Die Schrift selbst wählst du unter [Logo und Blatt](beleggestaltung-logo.md#logo-und-blatt).

| Teil | Größe | Gemeint ist |
| --- | --- | --- |
| Absenderzeile | 90 bis 130 % | Die kleine Zeile über der Anschrift |
| Empfänger | 85 bis 120 % | Die Anschrift des Kunden. Passt eine lange größer nicht mehr ins Anschriftfeld, bleibt sie in der Größe des Layouts |
| Angaben zum Beleg | 80 bis 130 % | Nummer, Datum, Kundennummer und Bezüge. Größer oder halbfett wachsen sie nach links, höchstens bis neben die Anschrift. Brauchen sie mehr Platz, beginnt der Betreff tiefer |
| Überschrift, Text, Summen | 80 bis 130 % | Titel; Einleitung, Zahlung und Schluss; Beträge unter der Tabelle |
| Tabelle | 80 bis 130 % | Alle Zeilen der Positionen, auf der Mahnung die Rechnungen. Passen Menge und Beträge neben breiten Rändern so nicht nebeneinander, wird die Tabelle auf diesem Beleg nur so groß, wie es geht |
| Tabellenkopf, Bezeichnung | 85 bis 130 % | Kopfzeile und Name der Position. Sie wachsen mit der Tabelle, ihre eigene Größe kommt dazu; zusammen bleiben es 80 bis 150 % |
| Fußzeile | 90 bis 130 % | Alle Spalten samt Registerangaben; der untere Rand wächst mit |

## Absender und Anschrift

- **Kleine Absenderzeile über der Anschrift:** Schalte sie aus, wenn dein Briefpapier oder Umschlag schon einen Absender trägt.
- **Anschrift der Firma in der Fußzeile:** Ausgeschaltet stehen in der automatischen Fußzeile nur Name, Kontakt, Bank und Steuernummern. In einer [eigenen Fußzeile](beleggestaltung-fusszeile.md) bestimmst du das selbst.
- Dein Name und deine Anschrift müssen auf jeder Rechnung stehen (§ 14 Abs. 4 Nr. 1 UStG). Ohne Briefpapier bleibt darum eine der beiden Stellen: Fehlt in der Fußzeile der Name, die Straße oder der Ort, druckt OpenBuch die Absenderzeile weiter. Mit Briefpapier können beide entfallen; ob die Anschrift darauf steht, kann OpenBuch nicht prüfen.
- **Anschrift von links** und **von oben** verschieben die Anschrift in ganzen Millimetern, wenn das Fenster deiner Umschläge anders sitzt; leer sind es 25 mm und 45 mm nach DIN 5008, Form B. Passt die Anschrift damit nicht mehr ganz in ein solches Fenster, steht ein Hinweis darunter. Speichern geht trotzdem.

## Eigene Layouts

Ein [eigenes Layout](belegvorlagen-hochladen.md) bekommt alle diese Angaben über den [Feldvertrag](belegvorlagen-felder.md#einstellungen-der-gestaltung) und richtet sich danach, soweit es sie liest. Die Vorlagen aus **Eingebautes Layout herunterladen** tun das schon.
