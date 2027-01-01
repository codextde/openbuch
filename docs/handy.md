---
title: "Am Handy"
description: >-
  OpenBuch am Handy: App-Sperre mit Passkey, Plus-Knopf für den Daumen, Dateien vom iPhone teilen und Kontakte aus dem
  Telefonbuch.
---

# Am Handy

[Installiere OpenBuch als App](einrichtung-oberflaeche.md#als-app-installieren), dann öffne im Menü ganz unten **Am Handy**. Am Rechner führt der Weg über [Mein Zugang](zugang.md). Was du hier einstellst, gilt nur für dieses Gerät.

Belege fotografierst du mit dem [Scanner](belege-scannen.md), auch ohne Netz. Mitteilungen auf das Gerät schaltest du unter [Benachrichtigungen](benachrichtigungen.md#als-mitteilung-auf-dem-gerät) ein.

## App-Sperre

Mit **App-Sperre** fragt OpenBuch auf diesem Gerät nach zehn Minuten ohne Benutzung nach deinem [Passkey](einrichtung-konto.md#anmelden-und-passkeys-verwalten), also nach Gesicht, Finger oder Code des Geräts. Was du gerade eingegeben hast, bleibt stehen. Ohne Passkey meldest du dich neu an. Im [Scanner](belege-scannen.md) zählt auch jedes Foto als Benutzung.

Ein Sicherheitsschlüssel öffnet die Sperre nur mit PIN oder Fingerabdruck. Zum Anmelden in anderen Browsern reicht er auch ohne.

Die Sperre gilt auch auf dem Server: Seiten, Daten und Dateien gibt er diesem Browser erst nach dem Entsperren wieder. Mit [mehreren Firmen](mehrere-firmen.md) gilt sie für alle. Im [SSO-Modus](installation-sso.md) entscheidet der Anmeldedienst, dort fehlt der Schalter.

[Mitteilungen](benachrichtigungen.md#als-mitteilung-auf-dem-gerät) kommen auch auf ein gesperrtes Gerät. Was davon auf dem Sperrbildschirm steht, stellst du am Handy selbst ein.

Die [OpenBuch-App](app.md) sperrt sich selbst, dort fehlt der Schalter. An der Sperre eines Browsers führt sie nicht vorbei: Ihre Anmeldelinks öffnen sich nur in der App, und ein Browser mit App-Sperre lehnt sie in jedem Fall ab.

## Plus-Knopf

Auf der Übersicht und in den Listen sitzt am Handy unten rechts ein **Plus**: Rechnung, Angebot, Beleg scannen, Kontakt. Mit **Plus-Knopf links** wechselt er die Seite.

## Vom iPhone teilen

Unter Android steht OpenBuch nach dem Installieren im Teilen-Menü. Auf iPhone und iPad übernimmt das ein Kurzbefehl, den du einmal anlegst. **Vom iPhone teilen** zeigt die Schritte und deine Adresse zum Kopieren. Du wählst, wohin die Dateien gehen:

- **Beleg:** Die Datei landet unter Belege und wird ausgelesen.
- **Unterlage am Kontakt:** Der Kurzbefehl fragt nach Name oder Kundennummer und legt die Datei zu den [Unterlagen des Kontakts](kontakte-notizen.md#unterlagen), etwa einen Vertrag aus einer Mail.

Das API-Token darf jeweils nur hochladen und nichts lesen; geht das Gerät verloren, [löschst du es](api-grundlagen.md#sicherheit).

## Kontakte aus dem Telefonbuch

Unter **Verkauf › Kontakte** im Menü **⋯** auf **Aus dem Telefonbuch** tippen. Chrome unter Android öffnet das Telefonbuch direkt. Überall sonst wählst du eine vCard-Datei (`.vcf`), auf dem iPhone aus der App Kontakte exportiert.

Du siehst alle Kontakte vorher und wählst aus, welche du als Kunden oder Lieferanten anlegst. Was es mit gleichem Namen oder gleicher E-Mail-Adresse schon gibt, ist markiert und nicht angehakt. Steht eine Firma dabei, wird die Person ihr [Ansprechpartner](kontakte-ansprechpartner.md). Fotos, Geburtstage und Notizen übernimmt OpenBuch nicht.

[Zurück zur Übersicht](ueberblick.md)
