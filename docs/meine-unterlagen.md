---
title: "Meine Unterlagen: Abrechnungen für Mitarbeiter"
description: >-
  Mitarbeiter laden ihre eigenen Abrechnungen und Lohnsteuerbescheinigungen selbst herunter: Zugang per Einladung geben,
  befristen und trennen.
---

# Meine Unterlagen

Statt jede Abrechnung zu mailen oder zu drucken, gibst du dem Mitarbeiter einen eigenen Zugang. Er sieht dort nur seine Abrechnungen, Lohnsteuerbescheinigungen und Meldungen zur Sozialversicherung, sonst nichts von der Firma.

## Zugang geben

Unter **Lohn** öffnest du den Mitarbeiter und findest unten die Karte **Meine Unterlagen**. Sie sieht, wer die Rechte „Lohn“ und „Zugänge verwalten“ hat, also immer ein Inhaber.

- **Einladen:** Ohne E-Mail-Adresse bekommst du einen Link zum Kopieren, mit Adresse schickt OpenBuch ihn gleich. Der Link gilt einmal und 72 Stunden; der Mitarbeiter legt damit seinen Zugang mit Passwort oder Passkey an. Eine neue Einladung ersetzt die offene.
- **Vorhandenen Zugang verbinden:** für Mitarbeiter, die schon mit OpenBuch arbeiten, und für Inhaber mit eigener Abrechnung. Ihre Rechte bleiben, dazu kommt der Menüpunkt **Meine Unterlagen**. Die Steuerberatung lässt sich nicht verbinden.
- **Zugriff bis:** Nach diesem Tag ist die Seite leer. Ohne Datum gilt der Zugriff weiter, auch nach dem Ausscheiden. Lass nach dem letzten Arbeitstag genug Zeit, denn die Lohnsteuerbescheinigung folgt erst danach.
- **Trennen** nimmt nur die Unterlagen weg. Den Zugang selbst sperrst oder entfernst du unter **Einstellungen › Sicherheit**.

Einladen und Verbinden gehen nur in den ersten Minuten nach der Anmeldung. Mit [Anmeldung nur über SSO](installation-sso.md) gibt es keine Einladungen: Der Mitarbeiter meldet sich einmal über den Anbieter an, danach verbindest du seinen Zugang. Dafür braucht er dort eine Gruppe aus `OIDC_GROUP_RECHTE`, etwa mit der Vorlage `belege`.

## Was der Mitarbeiter sieht

- **Abrechnungen:** sobald du sie [festgeschrieben](lohn-abrechnung.md#prüfen-und-festschreiben) hast, als PDF je Monat. Entwürfe erscheinen nie. Eine stornierte Abrechnung bleibt mit einem Hinweis stehen.
- **Lohnsteuerbescheinigungen:** sobald sie [übermittelt](lohn-bescheinigung.md#übermitteln) sind.
- **Meldungen zur Sozialversicherung:** sobald du sie als [abgegeben vermerkt](lohn-sv.md#bescheinigung-für-die-person) hast.

Hat der Zugang weitere [Rechte](rechte.md), etwa „Belege einreichen“, sieht er auch diese Seiten.

### Nachricht bei Neuem

Kommt etwas dazu, erfährt der Mitarbeiter es innerhalb einer Stunde: unter der Glocke, auf eingeschalteten Geräten und per E-Mail, wenn der [Versand](einrichtung-email.md) eingerichtet ist. Die Nachricht enthält nur den Link zur Seite, keinen Monat und keinen Betrag. Abschalten kann er sie unter [Benachrichtigungen](benachrichtigungen.md#was-du-erfahren-willst). Wer selbst den Lohn bearbeitet, bekommt keine.

Sag dem Mitarbeiter, wo er seine Abrechnung findet. Sie in ein digitales Postfach zu stellen reicht für § 108 GewO aus (BAG vom 28.01.2025, 9 AZR 48/24); wer online nicht darauf zugreifen kann, muss sie im Betrieb ansehen und ausdrucken können. Auch die Lohnsteuerbescheinigung darfst du elektronisch bereitstellen (§ 41b Abs. 1 Satz 3 EStG).

## Wer den Zugang verwaltet

Wer den Zugang gibt, öffnet Lohndaten. Einladen, sperren oder einen Link für ein neues Passwort schicken kann deshalb nur, wer selbst den Lohn sieht. Wer nur „Zugänge verwalten“ darf, sieht an der Einladung weder, für wen sie ist, noch an welche Adresse sie ging. Jede Änderung steht im Änderungsprotokoll.
