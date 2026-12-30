---
title: "Änderungsprotokoll und Anmeldungen"
description: >-
  Im Änderungsprotokoll von OpenBuch nachsehen, wer wann was geändert hat, alten und neuen Wert vergleichen,
  als CSV herunterladen und sehen, wer sich mit welchem Gerät angemeldet hat.
---

# Änderungsprotokoll und Anmeldungen

OpenBuch schreibt jede Änderung an den wichtigen Daten mit, unveränderlich und mit Prüfsumme verkettet ([wie das geschützt ist](buchhaltung-siegel.md)). Ansehen können es Inhaber unter **Einstellungen › Prüfung und Betrieb › Protokoll ansehen**. Andere Zugänge sehen die Seite nicht, weil auch Lohn und persönliche Angaben darin stehen.

## Änderungen

Jede Zeile nennt Zeitpunkt, Person und Vorgang, etwa „Rechnung geändert“, und welche Felder betroffen sind. Der Name des Datensatzes führt auf seine Seite.

- **Vergleich** zeigt je Feld den Wert vorher und nachher nebeneinander.
- **Alles zu diesem Datensatz** im Vergleich zeigt seine ganze Geschichte, bei einer Rechnung samt Positionen, Zahlungen und Mahnungen.
- **Filter:** Zeitraum, Bereich und Person. „OpenBuch selbst“ sind Einträge ohne Person, etwa vom nächtlichen Abruf. **Technische Einträge** sind Tabellen, die auf keiner Seite vorkommen.
- **Als CSV herunterladen** nimmt die Auswahl der Seite, je geändertem Feld eine Zeile, höchstens 20.000 Einträge. Das ganze Protokoll eines Jahres mit den Prüfsummen steht im [Jahresarchiv](exporte.md).

Passwörter, Schlüssel und Zugangsdaten zeigt weder die Seite noch die Datei.

## Gründe

Beim Stornieren einer Rechnung oder einer freien Buchung fragt OpenBuch nach dem **Grund**: ein üblicher zur Auswahl oder ein eigener Text. Er ist freiwillig, steht danach am Storno und im Protokoll. Beim Beleg gibt es ihn beim [Stornieren](belege-stornieren.md), in der Kasse steht er [im Text der Gegenzeile](kasse-laden.md#zeile-ändern-oder-stornieren). Anlagen haben kein Storno, sondern einen [Abgang](anlagen.md).

## Anmeldungen

Der Reiter **Anmeldungen** zeigt die letzten 200: wer, wann, womit (Passkey, Passwort, SSO) und mit welchem Gerät, etwa „Firefox auf macOS“. Vor dem Update steht kein Gerät dabei.

Die **IP-Adresse** speichert OpenBuch nur, wenn du sie dort einschaltest. Sie ist ein personenbezogenes Datum, sag also vorher Bescheid. OpenBuch löscht sie nach 90 Tagen, beim Ausschalten sofort, und schreibt sie nie in das unveränderliche Protokoll.

[Zurück zur Buchungslogik](buchhaltung.md)
