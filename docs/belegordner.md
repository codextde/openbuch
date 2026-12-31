---
title: "Belege aus einem Ordner holen (Scanner, Nextcloud, WebDAV)"
description: >-
  OpenBuch überwacht einen Ordner auf dem Server oder über WebDAV, etwa in Nextcloud, und legt neue Dateien als Belege
  unter „Zu prüfen“ ab, jede genau einmal.
---

# Belegordner

Scanner, Netzlaufwerk und Cloud legen Belege in einen Ordner, OpenBuch holt sie von dort. Neue Dateien stehen danach unter **Belege › Zu prüfen** wie [hochgeladene](belege-hochladen.md); Dateiarten und Größen sind dieselben.

Du richtest Ordner unter **Einstellungen › Erweiterungen** ein, bei **Ordner auf dem Server** oder **Nextcloud und WebDAV**. Mehrere sind möglich.

## Was mit den Dateien passiert

- OpenBuch sieht alle zwei Minuten in einen Ordner auf dem Server und alle 15 Minuten in einen über WebDAV. **Jetzt nachsehen** geht sofort.
- Eine Datei, die gerade noch geschrieben wird, wartet auf den nächsten Lauf: auf dem Server bis zehn Sekunden nach der letzten Änderung, über WebDAV eine Minute. Nennt der Server keine Zeit, kommt sie, sobald sie sich zwischen zwei Läufen nicht ändert.
- Übernommene Dateien verschiebt OpenBuch in den Unterordner **Übernommen**; den Namen kannst du ändern. Gelöscht wird nichts.
- Liegt derselbe Inhalt schon als Beleg vor, legt OpenBuch keinen zweiten an, auch wenn die Datei anders heißt. Hast du einen Beleg gelöscht und legst seine Datei zurück in den Ordner, kommt sie noch einmal.
- Abgelehnte Dateien, etwa mit falscher Dateiart, bleiben im Ordner liegen. Der Grund steht in der Liste. Ersetzt du die Datei, versucht OpenBuch es wieder.
- Unterordner, versteckte Dateien und halbfertige Kopien lässt OpenBuch aus.

## Nextcloud und WebDAV

1. In Nextcloud unter **Einstellungen › Sicherheit** ein App-Passwort anlegen.
2. In OpenBuch als Adresse die WebDAV-Adresse des Ordners eintragen, etwa `https://cloud.example.de/remote.php/dav/files/anna/Belege/`, dazu Benutzername und App-Passwort.

Ohne HTTPS geht es nur im eigenen Netz. Ältere Fassungen anderer WebDAV-Server prüfen beim Verschieben nicht immer, ob das Ziel schon existiert; OpenBuch wählt dann einen freien Namen wie „Rechnung (2).pdf“.

## Ordner auf dem Server

Der Betreiber gibt dafür einen Ordner frei. Er bindet ihn in den App-Container ein und nennt ihn in der Variable `OPENBUCH_BELEGORDNER`:

```yaml title="compose.override.yml"
services:
  app:
    environment:
      OPENBUCH_BELEGORDNER: /belegordner
    volumes:
      - /srv/scans:/belegordner
```

Der Benutzer des Containers muss dort lesen, schreiben und verschieben dürfen. Fehlt ein Recht, steht es am Ordner in den Einstellungen.

In OpenBuch wählst du dann den freigegebenen Ordner selbst oder einen Unterordner. Symbolische Links folgt OpenBuch nicht, damit kein Link auf andere Dateien des Containers zeigt.

Bei [mehreren Firmen](mehrere-firmen.md) sieht nur die erste Firma den ganzen Ordner. Jede weitere bekommt ihren eigenen darunter: `firmen/<Nummer>`.
