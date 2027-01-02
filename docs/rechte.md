---
title: "Rechte je Person: Mitarbeiter und Steuerberatung"
description: >-
  Mitarbeitern und der Steuerberatung einzelne Rechte geben: Vorlagen wie „Belege einreichen“ oder „Büro“,
  Rechte je Bereich, was sie auslösen und was nur Inhaber dürfen.
---

# Rechte je Person

Nicht jeder in der Firma braucht alles. Unter **Einstellungen › Sicherheit › Zugänge** gibst du Mitarbeitern und der Steuerberatung genau die Rechte, die sie für ihre Arbeit brauchen. Wie du einlädst, steht unter [Zugang für die Steuerberatung](steuerberatung.md#einladen). Mit [mehreren Firmen](mehrere-firmen.md) gelten Rolle und Rechte je Firma.

## Vorlagen

Beim Einladen wählst du die Rolle und eine Vorlage. **Einzeln festlegen** zeigt darunter jeden Bereich.

| Rolle | Vorlage | Was der Zugang darf |
| --- | --- | --- |
| Mitarbeiter | **Belege einreichen** | Belege hochladen und ausfüllen. Bucht nichts, sieht keine Zahlen. |
| Mitarbeiter | **Büro** | Angebote und Rechnungen schreiben, abschließen und mahnen, Kontakte pflegen, Belege erfassen |
| Mitarbeiter | **Buchhaltung** | Dazu Belege buchen, Bank, Kasse, Anlagen, Auswertungen, Steuern vorbereiten, Exporte. Ohne Lohn, Zahlungen, Senden an das Finanzamt und Einstellungen |
| Mitarbeiter | **Verkauf im Laden** | An der [Ladenkasse](ladenkasse-verkaufen.md) verkaufen, stornieren und abschließen, sonst nichts |
| Mitarbeiter | **Nur lesen** | Alles außer Lohn, Einstellungen und Zugängen ansehen |
| Mitarbeiter | **Lohn** | Mitarbeiter, Abrechnungen und die Angaben zum Lohn in den Einstellungen, sonst nichts |
| Steuerberatung | **Liest nur** | Der [Lesezugang](steuerberatung.md) wie bisher |
| Steuerberatung | **Arbeitet mit** | Dazu Belege buchen, Bankumsätze zuordnen, Kasse, Anlagen, freie Buchungen und Steuern vorbereiten |

## Bereiche

Je Bereich wählst du **Kein Zugriff**, **Ansehen** oder **Bearbeiten**. Was sich nur ganz erlauben lässt, etwa Rechnungen abschließen, steht als **Erlaubt**.

| Bereich | Bearbeiten heißt |
| --- | --- |
| Angebote und Rechnungen | Angebote, Rechnungsentwürfe, Lieferscheine, Zeiteinträge und [Kundenlinks](kundenportal.md) dazu |
| Rechnungen abschließen | Rechnungen festschreiben, versenden, stornieren und mahnen, Kundenlinks für Rechnungen anlegen |
| Kontakte und Artikel | Kunden, Lieferanten, Artikel und Textbausteine |
| Belege erfassen | Belege hochladen, ausfüllen und als Entwurf ablegen |
| Belege buchen | Belege buchen, stornieren und verrechnen, Dauerbelege |
| Bank | Umsätze abrufen und zuordnen, [Töpfe](bank-toepfe.md) |
| Kasse | Einnahmen und Ausgaben, Kassensturz |
| Ladenkasse | Im Laden [verkaufen](ladenkasse-verkaufen.md), stornieren, Geld bewegen und abschließen. Frühere Tage und ihre Summen zeigt erst das Recht **Kasse**, [Daten für die Prüfung](ladenkasse-pruefung.md) das Recht **Steuern vorbereiten**; einrichten kann sie nur der Inhaber |
| Überweisungen und Lastschriften | [Zahlungen](ueberweisungen.md) vorbereiten, Dateien für die Bank erstellen und, wenn es eingeschaltet ist, [an die Bank senden und freigeben](ueberweisungen-senden.md) |
| Anlagen und Fahrtenbuch | Anlagen, Abschreibungen, Fahrten und Darlehen |
| Buchhaltung und Auswertungen | Freie Buchungen, Planung, Jahresabschluss |
| Steuern vorbereiten | Umsatzsteuer, Jahreserklärungen, Finanzamt und Fristen |
| An das Finanzamt senden | Meldungen mit dem Zertifikat der Firma über ELSTER senden |
| Lohn | Mitarbeiter, Abrechnungen und Meldungen |
| Exporte | DATEV-Export und Jahresarchiv herunterladen |
| Austausch mit der Steuerberatung | [Rückfragen](austausch.md) stellen und beantworten, [Dateien](austausch.md#dateien) austauschen |
| Einstellungen | Firma, Gestaltung, Texte und Nummern |
| Zugänge verwalten | Mitarbeiter und Steuerberatung einladen, Rechte ändern, sperren |

Ganz ohne Bereich geht es für Mitarbeiter, die nur ihre eigenen Abrechnungen sehen sollen: [Meine Unterlagen](meine-unterlagen.md).

Seiten ohne Recht stehen nicht im Menü und öffnen sich nicht; die Schnellsuche findet nur, was der Zugang sehen darf. Knöpfe, für die ein zweites Recht nötig ist, fehlen: **Rest ausbuchen** an der Rechnung braucht „Bank“, das Lastschriftmandat am Kontakt „Überweisungen und Lastschriften“. Eine Vorlage für Dauerbelege oder wiederkehrende Rechnungen öffnet sich ohne das Recht zum Buchen oder Abschließen nur zum Ansehen. Entscheidend ist der Server: Er prüft jede Anfrage.

## Aufgaben, Kommentare und Benachrichtigungen

Sie haben keinen eigenen Bereich; jeder sieht davon, was zu seinen Rechten passt:

- **[Aufgaben](aufgaben.md)** bekommt, wer in mindestens einem Bereich bearbeitet. Neben den eigenen und selbst angelegten sieht er die an Dokumenten und Kontakten, die er öffnen darf. Hängt seine Aufgabe an einem Kontakt, den er nicht sehen darf, fehlt der Name des Kontakts.
- **[Kommentare](kontakte-verlauf.md#kommentare)** sieht, wer das Dokument sieht. Fremde löscht nur ein Inhaber.
- **[Benachrichtigungen](benachrichtigungen.md)** kommen nur zu Seiten, die der Zugang öffnen darf: Bewegungen auf den Konten mit „Bank“, Störungen beim Abruf nur an Inhaber.
- Der **[Verlauf](kontakte-verlauf.md)** am Kontakt zeigt Angebote und Rechnungen mit „Angebote und Rechnungen“, Belege von Lieferanten mit „Belege erfassen“, Überweisungen mit „Überweisungen und Lastschriften“.

Die Steuerberatung und **Angebote und Rechnungen** sehen Aufgaben und Kommentare nie, auch nicht mit zusätzlichen Rechten. Fragen an die Steuerberatung stellst du im [Austausch](austausch.md).

## Lohn in anderen Bereichen

Was jemand verdient, sieht nur, wer das Recht **Lohn** hat. Ohne es fehlt in Buchungen, Kontenblättern, Suche und Exporten der Name, etwa „Lohn Mai 2026“ statt „Lohn Mai 2026 · Jan Muster“; der Betrag der Buchung bleibt sichtbar. Unter **Fristen** fehlen die Meldungen zur Sozialversicherung und die Zahlungen aus Lohnbuchungen; dass eine Lohnsteuer-Anmeldung fällig ist, steht dort weiter. Das Jahresarchiv enthält dann keine Lohntabellen, und im Änderungsprotokoll darin fehlen die Zeilen dazu. Angaben zu Zugängen, Einladungen und die Steuernummer des Inhabers stehen nur im Archiv, das ein Inhaber herunterlädt, ebenso die Hashes und der [Prüfwert](exporte-inhalt-buchungen.md) des Änderungsprotokolls. Das gilt auch für die Steuerberatung. Unter **Überweisungen** fehlen Löhne ohne dieses Recht ganz, auch in Aufträgen an die Bank, ebenso Überweisungen mit dem Haken [**Gehört zum Lohn**](ueberweisungen.md#wer-darf-was).

> Bankumsätze zeigen, was die Bank geliefert hat. Steht ein Name im Verwendungszweck einer Gehaltsüberweisung, sieht ihn jeder mit dem Recht „Bank“.

**Nur für Inhaber** bleiben Bankkonten und Bankverbindungen samt IBAN und Zahlungslink auf den Rechnungen, der Bankwechsel, der Wechsel des Kontenrahmens, eigene Layouts und Briefpapier als Datei, die persönlichen Steuerdaten, Beschlussvorlagen, das Kalenderabo der Fristen, der Schalter für das [Senden an die Bank](ueberweisungen-senden.md) mit seiner Grenze, der Zahlungsweg der Steuern und die Sperrliste, die Anbieter für [Online-Zahlungen](kundenportal-bezahlen.md), das ELSTER-Zertifikat, der Mailversand, Schnittstellen und Tokens, Import, Backup und Betrieb, Ausschüttungen und andere Inhaber. In Belegtexte, Fußzeile, Zahlungsbedingungen und Textbausteine trägt sonst niemand eine IBAN ein, die ein Inhaber nicht schon hinterlegt hat.

## Steuerberatung

Der Lesezugang der Steuerberatung gilt immer, die Rechte kommen dazu. Bearbeiten kann sie erst, wenn sie sich mit einem Passkey oder mit Passwort und Authenticator-App anmeldet; sonst liest sie auch in diesen Bereichen nur. Einstellungen, Zahlungen, Rechnungen und Zugänge kann sie nicht bekommen. Lohn und das Senden an das Finanzamt schaltest du einzeln dazu.

## Rechte ändern

Im Menü **⋯** des Zugangs **Rechte ändern** wählen. Die Änderung gilt sofort, beendet die laufenden Sitzungen der Person, trennt ihre Geräte mit der [OpenBuch-App](app.md) und macht einen offenen Link für ein neues Passwort ungültig. Dazugeben kannst du Rechte nur in den ersten fünf Minuten nach deiner Anmeldung, wegnehmen jederzeit. Jede Änderung steht mit altem und neuem Stand im [Änderungsprotokoll](aenderungsprotokoll.md).

Auch die Rolle lässt sich so wechseln, etwa von **Angebote und Rechnungen** zu Mitarbeiter. Zum Inhaber wird ein Zugang nur per Einladung, und ein Inhaber verliert seine Rechte nicht: Ihn kann ein anderer sperren oder entfernen, den letzten niemand.

Wer **Zugänge verwalten** darf, gibt und nimmt nur, was er selbst darf, und kommt an keinen Zugang mit mehr Rechten heran. Verliert er das Recht, gelten seine offenen Einladungen nicht mehr.

## Im SSO-Modus

Mit `OIDC_GROUP_RECHTE` ordnest du Gruppen des Anmeldedienstes einer Vorlage zu, siehe [SSO](installation-sso.md). Rechte einzeln festlegen geht dort nicht.

## Bestehende Zugänge

Inhaber, Steuerberatung und **Angebote und Rechnungen** behalten genau den Zugang, den sie hatten. Neue Rechte bekommen sie nur, wenn du sie gibst.
