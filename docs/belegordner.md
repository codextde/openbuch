---
title: "Belege aus Scanner-Ordner, Nextcloud, OneDrive, Google Drive und Dropbox holen"
description: >-
  OpenBuch überwacht einen Ordner auf dem Server, über WebDAV oder in OneDrive, Google Drive und Dropbox und legt neue
  Dateien als Belege unter „Zu prüfen“ ab, jede genau einmal.
---

# Belegordner

Scanner, Netzlaufwerk und Cloud legen Belege in einen Ordner, OpenBuch holt sie von dort. Neue Dateien stehen danach unter **Belege › Zu prüfen** wie [hochgeladene](belege-hochladen.md); Dateiarten und Größen sind dieselben.

Du richtest Ordner unter **Einstellungen › Erweiterungen** ein, bei **Ordner auf dem Server**, **Nextcloud und WebDAV**, **OneDrive**, **Google Drive** oder **Dropbox**. Mehrere sind möglich. Rechnungen aus dem Portal eines Lieferanten kommen auf [einem von drei Wegen](#lieferantenportale) dazu.

## Was mit den Dateien passiert

- OpenBuch sieht alle zwei Minuten in einen Ordner auf dem Server und alle 15 Minuten in einen über WebDAV oder in der Cloud. **Jetzt nachsehen** geht sofort.
- Eine Datei, die gerade noch geschrieben wird, wartet auf den nächsten Lauf: auf dem Server bis zehn Sekunden nach der letzten Änderung, sonst eine Minute. Nennt der Server keine Zeit, kommt sie, sobald sie sich zwischen zwei Läufen nicht ändert.
- Übernommene Dateien verschiebt OpenBuch in den Unterordner **Übernommen**; den Namen kannst du ändern. Gelöscht wird nichts.
- Liegt derselbe Inhalt schon als Beleg vor, legt OpenBuch keinen zweiten an, auch wenn die Datei anders heißt. Hast du einen Beleg gelöscht und legst seine Datei zurück in den Ordner, kommt sie noch einmal.
- Abgelehnte Dateien, etwa mit falscher Dateiart, bleiben im Ordner liegen. Der Grund steht in der Liste. Ersetzt du die Datei, versucht OpenBuch es wieder.
- Ersetzt jemand eine Datei, während OpenBuch sie gerade übernimmt, bleibt die neue Fassung liegen und kommt beim nächsten Lauf.
- Unterordner, versteckte Dateien und halbfertige Kopien lässt OpenBuch aus, in Google Drive auch Dokumente und Tabellen von Google.

## Nextcloud und WebDAV

1. In Nextcloud unter **Einstellungen › Sicherheit** ein App-Passwort anlegen.
2. In OpenBuch als Adresse die WebDAV-Adresse des Ordners eintragen, etwa `https://cloud.example.de/remote.php/dav/files/anna/Belege/`, dazu Benutzername und App-Passwort.

Ohne HTTPS geht es nur im eigenen Netz. Ältere Fassungen anderer WebDAV-Server prüfen beim Verschieben nicht immer, ob das Ziel schon existiert; OpenBuch wählt dann einen freien Namen wie „Rechnung (2).pdf“.

## OneDrive, Google Drive und Dropbox {#cloud}

Du legst beim Anbieter einmal eine eigene App an und meldest dich damit an. So geht der Zugriff nur an deine Installation. In OpenBuch wählst du bei **Ordner hinzufügen** den Anbieter; das Formular nennt die Schritte und die **Weiterleitungsadresse** für die App. Nach der Anmeldung öffnest du den Ordner, den OpenBuch überwachen soll.

| Anbieter | App anlegen | Rechte | Was OpenBuch damit sehen darf |
| --- | --- | --- | --- |
| OneDrive | [Microsoft Entra](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade) | `Files.ReadWrite` (delegiert) | dein OneDrive, keine Bibliotheken von SharePoint |
| Google Drive | [Google Cloud Console](https://console.cloud.google.com/apis/library/drive.googleapis.com) | `https://www.googleapis.com/auth/drive` | dein Google Drive samt geteilten Ablagen |
| Dropbox | [App Console](https://www.dropbox.com/developers/apps/create), **Scoped access**, **App folder** | `files.metadata.read`, `files.content.read`, `files.content.write` | nur den Ordner der App unter **Apps** |

- **Schreiben:** Das Recht braucht OpenBuch, um übernommene Dateien zu verschieben. Es ändert und löscht keine Datei.
- **Google:** Den kleineren Umfang `drive.file` kann OpenBuch nicht nehmen: Er gilt [nur für Dateien, die die App selbst angelegt oder geöffnet hat](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), nicht für das, was ein Scanner in den Ordner legt. Mit Google Workspace wählst du als Zielgruppe **Intern**. Mit **Extern** warnt Google beim Anmelden, dass die App nicht überprüft ist, und im Testmodus endet der Zugriff nach sieben Tagen.
- **Ein Konto je Anbieter:** Alle Ordner bei einem Anbieter nutzen dieselbe Anmeldung. Mit dem letzten Ordner löscht OpenBuch sie und beendet den Zugriff bei Google und Dropbox. Gelingt das dort nicht, sagt OpenBuch es, und du entziehst ihn in deinem Konto. Bei Microsoft entziehst du ihn in deinem Konto selbst, denn einer App bietet Microsoft das nicht an.
- **Zugriff beendet:** Entziehst du der App den Zugriff oder ändert sich dein Passwort, steht es am Ordner. **Neu anmelden** mit demselben Konto genügt, dann geht es weiter.
- **Dieselbe App wie für den Versand:** Hast du für [Google oder Microsoft](einrichtung-email-konto.md) schon eine, trag dort die zweite Weiterleitungsadresse und das Recht nach. Bei Google gilt der Zugriff dann für beides zusammen: Trennst du nur das Postfach oder nur den letzten Ordner, bleibt er bestehen, bis du auch das andere trennst.

Verwendete Schnittstellen: Microsoft Graph ([auflisten](https://learn.microsoft.com/en-us/graph/api/driveitem-list-children), [laden](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content), [verschieben](https://learn.microsoft.com/en-us/graph/api/driveitem-move)), Google Drive v3 ([Dateien](https://developers.google.com/workspace/drive/api/reference/rest/v3/files), [Ordner](https://developers.google.com/workspace/drive/api/guides/folder)) und Dropbox v2 ([Dateien](https://www.dropbox.com/developers/documentation/http/documentation), [Anmeldung](https://developers.dropbox.com/oauth-guide)).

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

## Lieferantenportale

Viele Anbieter legen Rechnungen nur in ihr Kundenportal. OpenBuch meldet sich dort nicht an: Das bräuchte dein Passwort, scheitert an der Zwei-Faktor-Anmeldung und bricht mit jeder neuen Oberfläche. Einer dieser Wege geht fast immer:

### Das Portal schickt die Rechnung per E-Mail

1. Richte das Postfach für [Belege per E-Mail](belege-email.md) ein und merk dir seine Adresse, etwa `belege@deine-firma.de`.
2. Trag sie im Portal als Empfänger für Rechnungen ein. Die Einstellung heißt dort oft „Rechnung per E-Mail“, „Rechnungsempfänger“ oder „Benachrichtigungen“.
3. Schickt das Portal nur an deine eigene Adresse, leite diese E-Mails mit einer Filterregel weiter.
4. Prüf bei der nächsten Rechnung, ob die Datei anhängt. Steht nur ein Link in der E-Mail, nimm den nächsten Weg.

### Du lädst sie herunter, OpenBuch holt sie ab

1. Leg in OneDrive, Google Drive, Dropbox oder Nextcloud einen Ordner an, etwa **Belege**, und [verbinde ihn](#cloud).
2. Lass das Programm des Anbieters diesen Ordner auf deinem Rechner abgleichen.
3. Wähl ihn im Browser als Ziel für Downloads: in Chrome und Edge unter **Einstellungen › Downloads**, in Firefox unter **Einstellungen › Allgemein › Downloads**. Am besten in einem eigenen Browserprofil, damit nur Rechnungen dort landen.
4. Lade die Rechnung im Portal herunter. Spätestens nach einer Viertelstunde steht sie unter **Belege › Zu prüfen**, und die Datei liegt im Unterordner **Übernommen**.

### Der Lieferant hat eine Schnittstelle: Ablauf in n8n

Der Ablauf [`rechnungen-vom-lieferanten.json`](https://github.com/codextde/openbuch/blob/main/deploy/n8n/rechnungen-vom-lieferanten.json) fragt jeden Morgen nach Rechnungen, lädt jede Datei und schickt sie an die [REST-API](api-belege.md).

1. In OpenBuch unter **Einstellungen › KI-Assistenten und API** [ein Token anlegen](api.md#einrichten), das Belege hochladen darf (`belege:anlegen`).
2. In n8n über **Import from File** den Ablauf laden.
3. Bei **Rechnungen auflisten**, **Je Rechnung**, **Liegt sie beim Lieferanten?** und den beiden Knoten danach Adresse, Zugang und Feldnamen des Lieferanten eintragen.
4. Bei **An OpenBuch** deine Adresse und das Token als **Bearer Auth** eintragen. `externalSource` ist ein kurzer Name für den Lieferanten in Kleinbuchstaben, `externalId` die Nummer der Rechnung.

Den Zugang des Lieferanten schickt der Ablauf nur an die Adresse aus **Rechnungen auflisten**. Liegt eine Datei auf einem anderen Server, lädt er sie ohne ihn.

`externalSource` und `externalId` sorgen zusammen dafür, dass jede Rechnung einmal kommt, auch wenn der Ablauf sie jeden Tag wieder sieht. Nimmt OpenBuch einen Beleg nicht an, endet der Ablauf mit einem Fehler und nennt den Grund.
