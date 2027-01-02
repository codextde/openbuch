---
title: "Dein Zugang: Passwort, E-Mail-Adresse und Sitzungen"
description: >-
  In OpenBuch ein vergessenes Passwort neu setzen, die Anmeldeadresse ändern, Sicherheitshinweise bekommen, einem Browser
  vertrauen und offene Sitzungen beenden.
---

# Dein Zugang

Unter **Mein Zugang** verwaltet jeder den eigenen Zugang: Inhaber kommen über **Einstellungen › Sicherheit** hin, Mitarbeiter über das Menü, die Steuerberatung über ihre Startseite. Wie du andere einlädst, steht unter [Zugang für die Steuerberatung](steuerberatung.md#einladen).

Was E-Mails verschickt, braucht einen eingerichteten [E-Mail-Versand](einrichtung-email.md) oder den [Systemversand](installation-konfiguration.md#systemversand) des Betreibers. Im [SSO-Modus](installation-sso.md) verwaltet der Anmeldedienst Adresse, Passwort und zweiten Faktor; hier stehen dann nur die Sitzungen.

## Passwort vergessen

Auf der Anmeldeseite **Passwort verwenden** und **Passwort vergessen?** wählen und die E-Mail-Adresse eintragen. Du bekommst einen Link, der einmal und 30 Minuten gilt. Nach dem neuen Passwort bist du auf allen Geräten abgemeldet. Offene Links zu einer neuen Anmeldeadresse, einer zweiten Adresse oder einem Passwort gelten dann nicht mehr, gleich auf welchem Weg du es geändert hast.

- Die Seite sagt nie, ob es zu einer Adresse einen Zugang gibt.
- Passkeys und Authenticator-App bleiben. Hast du eine Authenticator-App, brauchst du ihren Code weiterhin.
- Meldest du dich [nur mit Passkey](einrichtung-konto.md#konto-anlegen) an, bekommst du statt des Links eine Erklärung: Sonst genügte dein Postfach für den Zugang. Ein Inhaber lässt das Passwort wieder zu; für einen Inhaber geht das [auf dem Server](installation-probleme.md#kein-passkey-geht-mehr).
- Arbeitest du in [mehreren Firmen](mehrere-firmen.md#zugänge-und-rechte) dieser Installation, kommt der Link nur über den [Systemversand](installation-konfiguration.md#systemversand). Ob er dich erreicht, steht unter **E-Mail-Adressen**. Leg sonst zwei Passkeys auf verschiedenen Geräten an.
- Ohne E-Mail-Versand fehlt der Link auf der Anmeldeseite. Dann hilft ein Inhaber mit einem [Link für ein neues Passwort](steuerberatung.md#neues-passwort).

## Anmeldeadresse ändern

Unter **E-Mail-Adressen** auf **Ändern** klicken, in den ersten fünf Minuten nach der Anmeldung. Die neue Adresse bekommt einen Link, der eine Stunde gilt. Bis du ihn dort bestätigst, bleibt die alte gültig; danach meldest du dich neu an.

Die alte Adresse bekommt eine Nachricht mit einem Weg zurück. Warst du es nicht, nimmst du die Änderung damit sieben Tage lang zurück: Alle Sitzungen enden, und du setzt gleich ein neues Passwort.

## Zweite Adresse und Sicherheitshinweise

OpenBuch schreibt dir, wenn sich ein neues Gerät mit deinem Zugang anmeldet oder jemand Passwort, E-Mail-Adresse, Passkeys oder Authenticator-App ändert. Inhaber erfahren außerdem von einer neuen Bankverbindung auf Rechnungen, von neuen API-Tokens, von einem neuen oder geänderten [Bankzugang über FinTS](installation-fints.md#konten-verbinden) und wenn jemand das [Senden an die Bank](ueberweisungen-senden.md) einschaltet oder dessen Grenze lockert. Dasselbe gilt, wenn sich der [E-Mail-Zugang](einrichtung-email.md) oder die Antwortadresse ändert. Die Hinweise kommen innerhalb weniger Minuten.

Kann OpenBuch keine E-Mails senden, stehen die Hinweise auf der Übersicht und gehen hinaus, sobald es wieder geht, höchstens 30 Tage lang.

Eine **zweite Adresse** bekommt dieselben Hinweise und den Link aus „Passwort vergessen?“. Nimm eine, an die du auch kommst, wenn das erste Postfach weg ist. Trägst du eine ein, bekommt deine Anmeldeadresse sofort eine Nachricht.

## Sichere Passwörter

Ein Passwort braucht mindestens 12 Zeichen. Reihen wie „123456789012“, den eigenen Namen und die häufigsten bekannten Passwörter lehnt OpenBuch ab; die Liste dafür liegt bei und braucht kein Netz.

Inhaber können unter **Einstellungen › Sicherheit** zusätzlich bei [Have I Been Pwned](https://haveibeenpwned.com/Passwords) nachsehen lassen. Der Dienst bekommt nur die ersten fünf Zeichen einer Prüfsumme und die IP-Adresse des Servers. Antwortet er nicht, zählt nur die mitgelieferte Liste.

## Diesem Browser vertrauen

Meldest du dich mit Passwort und [Authenticator-App](einrichtung-konto.md#anmeldung-mit-authenticator-app) an, kannst du dem Browser 30 oder 90 Tage vertrauen. So lange genügt dort das Passwort. Ein neues Passwort, eine neue Anmeldeadresse, eine geänderte Authenticator-App und eine Sperre beenden das sofort.

## Offene Sitzungen

**Offene Sitzungen** zeigt, wo du angemeldet bist, und die Browser, denen du vertraust. **Beenden** meldet ein Gerät ab, **Überall abmelden** alle, auch dieses. Unter **Letzte Anmeldungen** stehen die letzten zehn mit Art und Gerät. Die Anmeldungen aller Zugänge sehen Inhaber im [Änderungsprotokoll](aenderungsprotokoll.md#anmeldungen).

Ein Browser mit [App-Sperre](handy.md#app-sperre) verlangt nach zehn Minuten ohne Benutzung deinen Passkey.

Hast du ein Handy mit der [OpenBuch-App](app.md) verbunden, steht es darüber unter **Geräte mit der OpenBuch-App**. **Trennen** beendet den Zugang sofort; **Überall abmelden**, ein neues Passwort und eine neue Anmeldeadresse trennen alle.

[Zurück zur Übersicht](ueberblick.md)
