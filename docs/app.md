---
title: "OpenBuch-App verbinden"
description: >-
  Dein Handy mit der OpenBuch-App verbinden: erlauben, Code scannen, was mit deinem Zugang geht, Geräte trennen und was die
  App-Sperre schützt.
---

# OpenBuch-App verbinden

> [!NOTE]
> Die App für Android gibt es bei [Google Play](https://play.google.com/store/apps/details?id=de.codext.openbuch). Die App für iPhone und iPad liegt zur Prüfung bei Apple. Bis sie im App Store steht, [installierst du OpenBuch dort aus dem Browser](einrichtung-oberflaeche.md#als-app-installieren); [Scanner](belege-scannen.md), [Mitteilungen](benachrichtigungen.md#als-mitteilung-auf-dem-gerät) und [App-Sperre](handy.md#app-sperre) gibt es dort auch.

## Erlauben

Ab Werk lässt OpenBuch keine App herein. Ein Inhaber schaltet unter **Einstellungen › KI-Assistenten und API** den Schalter **OpenBuch-App erlauben** ein. Der Zugang für die API und für KI-Assistenten kann dabei ausgeschaltet bleiben.

Schaltet er die App wieder aus, kommt kein Gerät mehr an Daten, und offene Ansichten in der App enden sofort. Die Geräte bleiben verbunden: Wird die App wieder erlaubt, geht es ohne neue Anmeldung weiter.

## Handy verbinden

Jede Person verbindet ihr eigenes Handy.

1. In OpenBuch **Am Handy** öffnen: am Rechner über [Mein Zugang](zugang.md), am Handy im Menü ganz unten.
2. In der App den Code scannen oder die Adresse daneben eingeben. Hast du die Seite schon auf dem Handy offen, tippe auf **In der App öffnen**.
3. Im Browser anmelden, wie immer: mit Passkey, Passwort oder [Single Sign-on](installation-sso.md). Liegt die Anmeldung länger als fünf Minuten zurück, fragt OpenBuch noch einmal.
4. Name des Geräts und deine Rechte prüfen und auf **Verbinden** tippen.

Bestätige nur, was du gerade selbst auf deinem Handy gestartet hast. Mit [mehreren Firmen](mehrere-firmen.md) verbindest du jede Firma einzeln, mit dem Code aus der jeweiligen Firma.

## Was in der App geht

Die App zeigt nie mehr, als dein Zugang erlaubt. Ändert ein Inhaber deine [Rechte](rechte.md), meldet OpenBuch dich überall ab, auch in der App. Danach verbindest du sie neu.

| In der App | Dafür brauchst du |
| --- | --- |
| OpenBuch öffnen | einen Zugang, gleich mit welcher Rolle |
| Belege fotografieren und hochladen | **Belege erfassen**, Bearbeiten |
| Einnahmen, Ausgaben und offene Beträge auf einen Blick | **Buchhaltung und Auswertungen**, Ansehen |
| Mitteilungen | einen Zugang als Inhaber oder Mitarbeiter; es kommt, was du unter [Benachrichtigungen](benachrichtigungen.md) für dein Gerät gewählt hast |

Fehlt dir etwas davon, steht es vor dem Verbinden da. In der App änderst du weder Passwort noch Passkeys noch zweiten Faktor, und du lädst dort niemanden ein: Das geht im Browser.

Mit Single Sign-on fragt OpenBuch deinen Anmeldedienst beim Verbinden. Nach zwölf Stunden verbindest du die App neu, um Seiten zu öffnen; Belege hochladen und Zahlen sehen geht bis zu 30 Tage.

## Geräte trennen

**Am Handy** und **Mein Zugang** zeigen deine Geräte mit der letzten Benutzung. Mit **Trennen** kann das Gerät sofort nichts mehr, auch eine gerade offene Ansicht. Inhaber sehen alle Geräte der Firma unter **Einstellungen › KI-Assistenten und API** und trennen dort auch fremde.

Alle Geräte einer Person trennt OpenBuch von selbst, wenn sie

- ein neues Passwort, eine neue Anmeldeadresse oder einen geänderten zweiten Faktor bekommt,
- **Nur mit Passkey anmelden** einschaltet,
- **Überall abmelden** wählt; ein Gerät, das du gerade in diesem Browser bestätigt hast, kommt dann auch nicht mehr herein,
- andere Rechte oder eine andere Rolle bekommt, gesperrt oder entfernt wird; mit mehreren Firmen trifft das nur die Geräte dieser Firma.

Auch der Betreiber trennt sie, wenn er auf dem Server ein [Konto zurücksetzt](installation-probleme.md#kein-passkey-geht-mehr), die [Art der Anmeldung umstellt](installation-sso.md) oder im SSO-Modus eine Identität ersetzt.

Benutzt du die App 30 Tage nicht, endet die Verbindung ebenfalls. Verbinden und Trennen stehen im [Änderungsprotokoll](aenderungsprotokoll.md).

**Handy verloren?** Trenne es im Browser unter **Mein Zugang**. Ein neues Passwort brauchst du deshalb nicht.

## App-Sperre

Die App sperrt sich selbst, mit Gesicht, Finger oder Code des Handys. Der Schalter unter [Am Handy](handy.md#app-sperre) gehört zum Browser und fehlt deshalb in der App. Ob die Sperre der App eingeschaltet ist, kann dein Server nicht prüfen. Ein verlorenes Handy trennst du also in jedem Fall.

[Zurück zur Übersicht](ueberblick.md)
