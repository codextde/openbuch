---
title: "Viele Kontakte ändern, exportieren und zusammenführen"
description: >-
  Mehrere Kontakte auf einmal ändern, als CSV oder vCard speichern und Dubletten zu einem Kontakt zusammenführen.
---

# Kontakte aufräumen

In der Liste der [Kontakte](kontakte.md) änderst du viele auf einmal, nimmst sie als Datei mit und führst doppelte zusammen.

## Viele Kontakte auf einmal

„Auswählen“ in der Kontaktliste setzt vor jede Zeile ein Kästchen. „Alle“ meint alles, was die Liste mit Suche, Rolle und Tags gerade zeigt. Unter „Aktion“ stehen dann:

- Tag hinzufügen oder entfernen
- Zahlungsziel setzen; leer gilt wieder das Ziel aus den Firmendaten. Lieferanten bleiben aus, ebenso Kunden, deren eigenes Skonto länger liefe als das neue Ziel.
- Archivieren und Wiederherstellen
- Löschen: nur, worauf nichts verweist. Alles andere bleibt stehen und wird mit dem Grund aufgezählt.
- Als CSV oder vCard speichern
- Zusammenführen, wenn genau zwei gewählt sind

## Kontakte mitnehmen

`⋯` über der Kontaktliste speichert, was sie gerade zeigt, die Auswahl nur die gewählten:

- **CSV** mit denselben Spalten, die der [CSV-Import](csv-import-kontakte.md#kontakte) liest, für Excel lesbar (UTF-8 mit BOM, Semikolon). Jede weitere Person eines Kontakts steht in einer eigenen Zeile mit derselben Nummer.
- **vCard** 3.0, weil Outlook, Google und Apple diese Fassung alle einlesen; je Firma und je aktivem Ansprechpartner eine Karte, wie im [Adressbuch](adressbuch.md).

## Zwei Kontakte zusammenführen

Steht ein Kunde oder Lieferant doppelt da, führt `⋯ › Dubletten zusammenführen` in der Kontaktliste zu Vorschlägen: gleiche USt-IdNr., gleiche IBAN oder ähnlicher Name am selben Ort. Auf der Seite eines Kontakts steht derselbe Hinweis. Zwei andere Kontakte wählt man in der Liste.

Du bestimmst, welcher Kontakt bleibt und je abweichendem Feld, welche Angabe gilt, auch bei Markenprofil, Zahlungskonto, Zahlungserinnerungen, dem Vermerk zur E-Rechnung und den DATEV-Personenkonten. E-Mail-Adressen, Telefonnummern, Bankverbindungen und weitere Anschriften kommen von beiden. Zum bleibenden wandern Entwürfe, wiederkehrende Rechnungen, Dauerbelege, offene Zeiteinträge und Weiterberechnungen, Ansprechpartner, Notizen, Unterlagen, Tags, Textbausteine, Rabatte und [sonstige Posten](sonstige-posten.md) wie Kautionen und Darlehen.

Festgeschriebene Belege, Mandate und das Archiv ändert niemand (GoBD Rz. 107 ff.). Sie nennen weiter den alten Kontakt mit seiner gedruckten Anschrift. OpenBuch merkt sich, worin er aufgegangen ist, und zählt sie überall zum bleibenden: Kontaktseite, offene Posten, Mahnwesen, Bankabgleich und Auswertungen. Die Zusammenfassende Meldung nimmt weiter die USt-IdNr., die auf der Rechnung steht (§ 18a UStG). Der alte Kontakt steht im Archiv und lässt sich nicht wiederherstellen.

Nummernkreise je Kunde bleiben beim alten Kontakt, ebenso ein DATEV-Personenkonto, das schon in einem Export stand: Seine Belege samt Zahlung und Storno stehen in DATEV weiter auf diesem Konto. Die Auswahl nennt solche Konten. War das Konto noch in keinem Export, bucht der nächste auch die Belege des alten Kontakts auf das des bleibenden. Hat der bleibende Kontakt keine Kundennummer, bekommt er die des anderen, solange sie in keiner Belegnummer steckt.
