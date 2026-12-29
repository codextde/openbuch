---
title: "Positionen einfügen und Artikel dahinter ändern"
description: >-
  Positionen mitten in der Liste oder aus Excel einfügen, den Artikel hinter einer Position öffnen und geänderte Preise in Entwürfe und Vorlagen übernehmen.
---

# Positionen einfügen und Artikel dahinter

Gilt in [Rechnungen](rechnungen.md#positionen), [Angeboten](angebote.md), [Auftragsbestätigungen](auftragsbestaetigungen.md) und [wiederkehrenden Rechnungen](rechnungen-wiederkehrend.md).

## Positionen einfügen

- **Mitten in der Liste:** `⋯` → **Position darunter einfügen** oder `Strg+Enter` (am Mac `⌘+Enter`) in einem Feld der Position. Der Cursor steht danach in der neuen Bezeichnung, dort wählst du auch einen Artikel. **Überschrift darunter einfügen** beginnt einen neuen Abschnitt. Im Angebot steht die neue Position hinter den Alternativen.
- **Mehrere auf einmal:** Der Pfeil neben **Position hinzufügen** öffnet **Mehrere Positionen einfügen**. Dort gibst du an, wie viele leere Positionen du brauchst (1 bis 10), oder fügst Zeilen aus Excel, Numbers oder LibreOffice ein.
- **Aus einer Tabelle:** Kopierst du Zeilen in ein Feld der Positionen, öffnet sich derselbe Dialog mit einer Vorschau. OpenBuch erkennt die Spalten an ihren Namen (Bezeichnung, Beschreibung, Menge, Einheit, Einzelpreis, USt, Art.-Nr.), ohne Kopfzeile am Inhalt. Passt eine Artikelnummer oder Bezeichnung zum Katalog, kommen fehlende Angaben vom Artikel. Heißt die Preisspalte **Nettopreis** oder **Bruttopreis** und rechnet der Beleg anders, rechnet OpenBuch die Preise um und sagt es unter der Vorschau.

## Artikel hinter einer Position

- `⋯` → **Artikel öffnen** zeigt den ganzen Artikel am Rand, mit interner Notiz und Rabatten je Kunde. Du änderst und speicherst ihn, ohne den Beleg zu verlassen.
- Weichen Preis, Bezeichnung oder Text der Position vom Artikel ab, bietet `⋯` **In den Artikel übernehmen** an. OpenBuch zeigt alt und neu und fragt, was der Artikel bekommt. Von allein ändert eine Position ihren Artikel nie.

## Wenn sich Artikel oder Kunde geändert haben

- Hat sich der Artikel geändert, seit er im Entwurf steht, nennt ein Hinweis über den Positionen alten und neuen Wert. Du übernimmst alles, einen Teil oder nichts. Von Hand geänderte Positionen sind nicht angehakt. Danach meldet sich der Hinweis erst bei der nächsten Änderung wieder.
- Haben sich Name, Anschrift, Kennungen oder Zahlungsziel des Kunden seit dem letzten Speichern geändert, steht das oben im Entwurf.

### Geänderte Artikel in Vorlagen

Ändert sich der Preis oder Text eines Artikels, den eine Vorlage nennt, steht in der Liste der wiederkehrenden Rechnungen **Preise geändert** bzw. **Artikel geändert** an ihr.

Über der Liste öffnest du **Ansehen und übernehmen**: OpenBuch zeigt je Position alt und neu und gleicht alle gewählten Vorlagen auf einmal an. Von Hand geänderte Positionen bleiben; über sie entscheidest du in der Vorlage selbst.
