---
title: "Mehrere Firmen in einer Installation"
description: >-
  Eine weitere Firma in OpenBuch anlegen, mit einem Klick wechseln, alle Firmen auf einer Seite sehen, Rechte je Firma
  vergeben und was das für Backup, Befehle und API heißt.
---

# Mehrere Firmen

Eine Installation von OpenBuch führt so viele Firmen, wie du willst: das zweite Gewerbe, die GmbH neben dem Einzelunternehmen, die Firma deiner Partnerin. Du meldest dich einmal an und wechselst mit einem Klick. Jede Firma hat eine eigene Datenbank, eigene Belegdateien, Nummernkreise, Zugangsdaten und Rechte.

Mit nur einer Firma ist davon nichts zu sehen, und nichts ändert sich.

## Neue Firma anlegen

Das darf, wer Inhaber der ersten Firma ist: Er betreibt die Installation. Unter **Einstellungen › Firma › Weitere Firma** gibst du an:

| Angabe | Wozu |
| --- | --- |
| Name, Rechtsform und Kontenrahmen | Wie bei der [Einrichtung](einrichtung.md). Nach der ersten Buchung steht der Kontenrahmen fest |
| Farbe | Daran erkennst du in der Navigation, wo du gerade arbeitest |
| Kürzel in der Adresse | Die Firma liegt unter `/f/<Kürzel>/`. Es lässt sich später nicht ändern |
| Vorlage | Übernimmt auf Wunsch Beleggestaltung, Texte, Zahlungsbedingungen, Einheiten und Artikel aus einer Firma, in der du Inhaber bist |

Kontakte, Logo, Bankverbindungen, Steuernummern und Zugänge zu Banken oder Postfächern übernimmt OpenBuch nie. Das Anlegen dauert etwa eine Minute, die anderen Firmen laufen dabei weiter. Danach trägst du in der neuen Firma Anschrift und Steuernummer ein wie in der ersten.

Mit der zweiten Firma bekommt auch die erste ein Kürzel in der Adresse. Alte Links, Lesezeichen, Kundenlinks und Adressen für Webhooks führen weiter in die erste Firma.

## Wechseln

Oben in der Navigation stehen Zeichen und Name der Firma, in der du arbeitest. Ein Klick darauf zeigt deine anderen Firmen. Jeder Tab bleibt in seiner Firma, du kannst also zwei nebeneinander offen haben.

**Alle Firmen** zeigt je Firma neue Belege, Bankumsätze ohne Zuordnung, die nächsten Fristen, Überfälliges und die Kontostände. Du siehst dort nur, was du in der jeweiligen Firma sehen darfst. Nach der Anmeldung landest du auf dieser Seite, wenn du in mehreren Firmen einen Zugang hast.

## Zugänge und Rechte

Passwort, Passkeys und Sitzung gehören zur Person und gelten überall. [Rolle und Rechte](rechte.md) gelten je Firma: Wer in der einen Inhaber ist, kann in der anderen nur Belege einreichen, und wer in einer Firma keinen Zugang hat, erfährt nicht, dass es sie gibt.

Eingeladen wird in der Firma, um die es geht. Hat die Person schon ein Konto, meldet sie sich über den Einladungslink an und tritt bei. **Zugang sperren** gilt für diese eine Firma.

## Firma archivieren

Unter **Alle Firmen › Firmen verwalten** nimmst du eine Firma aus dem Umschalter. Niemand kann sie öffnen, Bankabruf, Erinnerungen und Serienrechnungen halten an. Daten, Belege und Backup bleiben für die [Aufbewahrungsfrist](https://www.gesetze-im-internet.de/ao_1977/__147.html), zurückholen geht jederzeit. Löschen lässt sich eine Firma in der Oberfläche nicht. Die erste Firma trägt die Installation und lässt sich nicht archivieren.

## Eine Installation oder mehrere

| | Mehrere Firmen, eine Installation | [Mehrere Instanzen](installation-instanzen.md) |
| --- | --- | --- |
| Passt für | eigene Firmen, Familie | Firmen fremder Kunden, die du betreibst |
| Daten | eigene Datenbank und eigenes Belegverzeichnis je Firma, ein Datenbankserver, ein Schlüssel | alles getrennt, auch Schlüssel, Sperren und Updates |
| Anmeldung | ein Konto für alle | je Instanz eines, oder [SSO](installation-sso.md) mit [Firmenportal](installation-firmenportal.md) |
| Übergeben | [Export](installation-fuer-andere.md#alle-jahre-exportieren) je Firma | die ganze Instanz |

Mit [SSO](installation-sso.md) als einziger Anmeldung geht nur der Weg über mehrere Instanzen.

## Für den Betrieb

**Datenbanken.** Neben der Datenbank der ersten Firma (`haben`) entstehen `haben_zentrale` mit Konten und Sitzungen und je weiterer Firma `haben_firma_2`, `haben_firma_3` und so weiter. Die Belege liegen unter `firmen/<Nummer>/` im Belegverzeichnis. Updates bringen alle Datenbanken beim Start auf den neuen Stand.

**Neustart.** Mit [getrennten Datenbankrollen](installation-konfiguration.md#getrennte-datenbankrollen) darf die laufende App keine Datenbank anlegen. Das übernimmt dann der nächste Start des Containers. Mit [`OPENBUCH_NEUSTART=true`](installation-konfiguration.md#umgebungsvariablen) bietet OpenBuch ihn nach dem Anlegen als Knopf an, sonst startest du den Container selbst neu. Fehlt auch der Rolle für die Migrationen das Recht, gibst du es ihr einmal: `ALTER ROLE haben CREATEDB;`.

**Backup.** Der Backup-Container sichert alle Datenbanken, auch archivierte, in denselben Stand: die erste wie bisher, jede weitere unter `firmen/<Datenbank>/`. Der Test-Restore prüft jede. Aktualisiere den Backup-Container zusammen mit der App, ein älterer sichert nur die erste Firma. Beim [Wiederherstellen](installation-wiederherstellen.md#wiederherstellen) ersetzt ein Stand alle Firmen gemeinsam. Eine Firma, die es im Stand noch nicht gab, bleibt unter einem Namen mit Zeitstempel in der Datenbank liegen.

**Umgebung.** Systemversand und eBay-Angaben aus der Umgebung gelten nur für die erste Firma. Jede weitere trägt ihren E-Mail-Versand und ihre Zugänge in den Einstellungen ein, sonst gingen ihre Rechnungen unter fremdem Namen hinaus.

**Befehle.** `HABEN_FIRMA=<Kürzel>` wählt die Firma für `haben status`, `haben kennzeichen`, `haben export` und den Import. `haben dateien-aufraeumen` und `haben dateien-umstellen` gehen alle Firmen durch.

**API, MCP und CardDAV.** Ein Token gehört zu der Firma, in der du es anlegst. Mit mehreren Firmen steht ihr Kürzel in der Adresse, etwa `https://openbuch.example.de/f/werkstatt/api/v1`. Ohne Kürzel antwortet die erste Firma, damit bestehende Anbindungen weiterlaufen.

[Zurück zur Übersicht](ueberblick.md)
