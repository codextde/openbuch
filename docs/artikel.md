---
title: "Artikel: Nummer, GTIN, Einkaufspreis und Liste"
description: >-
  Artikel als Produkt oder Dienstleistung anlegen, mit GTIN und Einkaufspreis, die Liste filtern, mehrere löschen und Preise per CSV ändern.
---

# Artikel verwalten

Was ein Artikel im Beleg tut, steht unter [Artikelkatalog](rechnungen-artikel.md#artikelkatalog).

## Angaben am Artikel

- **Preis:** bis zu vier Nachkommastellen, etwa `0,0185` für Klicks, Strom oder Schrauben. Auf Cent gerundet wird erst der Betrag der Position.
- **Art** unterscheidet Produkte und Dienstleistungen. Sie wählt die übliche Einheit vor (Stk. oder Std.) und filtert die Liste. Hat ein Beleg nur Produkte und als Umsatzsteuer eine Behandlung für Leistungen im Ausland, etwa Reverse Charge, schlägt OpenBuch die innergemeinschaftliche Lieferung oder die Ausfuhr vor, und umgekehrt.
- Eine **Artikelnummer** gibt es nur einmal, auch neben archivierten Artikeln. Für einen neuen Artikel schlägt OpenBuch die nächste vor: die höchste Zahl der längsten Nummernreihe plus eins, aus `ART-0010` wird `ART-0011`.
- **GTIN / EAN** ist die Nummer unter dem Strichcode mit 8, 12, 13 oder 14 Ziffern; OpenBuch prüft die Prüfziffer. In der E-Rechnung steht sie an der Position (BT-157), auf dem Blatt nicht.
- **Warum 0 %?** erscheint bei 0 % Umsatzsteuer, wenn du eine Ladenkasse betreibst und kein Kleinunternehmer bist: Nullsteuersatz nach § 12 Abs. 3 UStG, etwa für Solarmodule, oder steuerfrei nach § 4 UStG, etwa Briefmarken zum Postwert. Die [Ladenkasse](ladenkasse-einrichten.md) verkauft den Artikel nur mit dieser Angabe.
- Der **Einkaufspreis** (netto je Einheit) bleibt bei dir: Er steht auf keinem Beleg, und der Zugang Vertrieb sieht ihn nicht. Darunter und in der Spalte **Marge** steht, was vom Nettopreis bleibt.

## Die Liste

Über ihr suchst du nach Bezeichnung, Nummer, GTIN oder Text und filterst nach der Art; **Archiviert** zeigt die abgelegten Artikel. Unter **Ansicht** wählst du die Reihenfolge und die Spalten, etwa GTIN, Einkaufspreis oder Marge; dieser Browser merkt sie sich.

- **Kopieren** im Menü `⋯` einer Zeile öffnet einen neuen Artikel mit denselben Angaben, ohne Nummer, GTIN, Bild und Kundenrabatte.
- Mit den Kästchen vorn wählst du mehrere aus und archivierst oder löschst sie zusammen. **Löschen** geht nur, solange ein Artikel auf keinem Beleg, in keiner Vorlage und an keinem Zeiteintrag steht, auch nicht mit seiner Artikelnummer. Die übrigen bleiben, und OpenBuch nennt ihre Zahl.

## Preise in einer Tabelle ändern

1. **⋯ › CSV exportieren** im Seitenkopf lädt die gezeigten Artikel mit dem gesetzten Filter und den Spalten des [CSV-Imports](csv-import-artikel.md#artikel).
2. Ändere die Preise in der Tabelle.
3. Lies die Datei mit **Vorhandene aktualisieren** wieder ein; dafür braucht jeder Artikel eine Artikelnummer.
