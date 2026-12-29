---
title: "Ausgabe ohne Rechnung: Eigenbeleg erfassen"
description: >-
  Parkautomat, verlorene Quittung oder Strom fürs Betriebsauto: OpenBuch schreibt einen Eigenbeleg und bucht die Ausgabe
  ohne Vorsteuer.
---

# Ausgabe ohne Rechnung

Für manche Ausgaben gibt es keine Rechnung: Der Parkautomat druckt nichts, die Quittung ist weg, oder du lädst das Betriebsauto zu Hause. Ohne Beleg darf nichts gebucht werden ([GoBD, Rz. 61](https://ao.bundesfinanzministerium.de/ao/2024/Anhaenge/BMF-Schreiben-und-gleichlautende-Laendererlasse/Anhang-64/inhalt.html)). OpenBuch schreibt deshalb aus deinen Angaben einen **Eigenbeleg** als PDF.

1. Auf der Seite **Belege** **Ausgabe ohne Rechnung erfassen** wählen.
2. Datum, Betrag, Empfänger und Zweck eintragen, dazu, warum es keine Rechnung gibt.
3. [Kategorie](belege-kategorien.md) und Bezahlung wählen: privat, Geschäftskonto oder Kasse.
4. **Erfassen und buchen**. Mit **Als Entwurf speichern** bleibt der Beleg unter „Zu prüfen“.

- **Keine Vorsteuer:** Der ganze Betrag ist Ausgabe. Vorsteuer gibt es nur mit einer Rechnung ([§ 15 Abs. 1 UStG](https://www.gesetze-im-internet.de/ustg_1980/__15.html)). Trägst du am Entwurf Steuer ein, bucht OpenBuch ihn nicht. Bekommst du die Rechnung noch, storniere den Eigenbeleg und lade sie hoch.
- **Wenn das Buchen nicht geht,** etwa weil Geld in der Kasse fehlt, speichert OpenBuch den Beleg als Entwurf und nennt den Grund.
- **Sparsam verwenden:** Ein Eigenbeleg ist ein Notbehelf. Je genauer Zweck und Grund, desto eher erkennt ihn das Finanzamt an.

## Betriebsauto zu Hause laden

Mit **Betriebsauto zu Hause geladen** rechnet OpenBuch den Betrag selbst aus: geladene Menge mal Preis je kWh.

- **Menge:** beide Zählerstände oder die kWh, etwa aus der App der Wallbox.
- **Preis:** der Bruttopreis aus deinem Stromvertrag.
- **Aufheben:** Stromrechnung und Zählerstände gehören dazu. Der Eigenbeleg nennt beides.

Die früheren Monatspauschalen gelten seit 2026 nicht mehr (BMF-Schreiben vom 11.11.2025). OpenBuch bietet sie deshalb nicht an.
