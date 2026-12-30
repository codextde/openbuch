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

Als App auf dem Telefon oder Rechner installierst du jede Firma einzeln, dann stehen ihre Schnellzugriffe und das Teilen-Menü fest für sie. Teilst du einen Beleg an die App der ersten Firma von früher und hast in mehreren Firmen einen Zugang, legt OpenBuch ihn nicht auf gut Glück ab, sondern zeigt deine Firmen: Öffne die richtige, installiere sie und teile den Beleg an ihre App.

**Alle Firmen** zeigt je Firma neue Belege, Bankumsätze ohne Zuordnung, die nächsten Fristen, Überfälliges und die Kontostände. Du siehst dort nur, was du in der jeweiligen Firma sehen darfst. Nach der Anmeldung landest du auf dieser Seite, wenn du in mehreren Firmen einen Zugang hast.

## Zugänge und Rechte

Passwort, Passkeys und Sitzung gehören zur Person und gelten überall. [Rolle und Rechte](rechte.md) gelten je Firma: Wer in der einen Inhaber ist, kann in der anderen nur Belege einreichen, und wer in einer Firma keinen Zugang hat, erfährt nicht, dass es sie gibt.

Eingeladen wird in der Firma, um die es geht. Hat die Person schon ein Konto, meldet sie sich über den Einladungslink an und tritt bei. **Zugang sperren** gilt für diese eine Firma.

Mit der zweiten Firma gehört der Zugang allein der Person. Offene Links für ein neues Passwort enden dann, und kein Inhaber kann ihr noch einen schicken oder ihre E-Mail-Adresse ändern. Das macht sie selbst unter **Mein Konto** oder mit **Passwort vergessen?**. Wer seinen Zugang über eine Einladung bekommen hat, vergibt vor seiner zweiten Firma einmal ein neues Passwort, ebenso nach einem Link, den ein Inhaber erzeugt hat oder mitlesen konnte. Passkeys und zweite Adresse von vorher gelten dann nicht mehr. So kommt niemand mit hinein, der den Zugang einmal eingerichtet hat.

E-Mails zu diesem Zugang, etwa der Link bei **Passwort vergessen?**, gehen dann über keine Firma mehr: Deren Inhaber könnte sie im Postausgang lesen. Sie brauchen den [Systemversand](installation-konfiguration.md#systemversand) der Installation. Richte ihn mit der zweiten Firma ein, **Alle Firmen** erinnert Inhaber daran. Ohne ihn erreichen Links und Hinweise nur, wer in einer einzigen Firma arbeitet; allen anderen hilft ein [Passkey](einrichtung-konto.md), und die Hinweise stehen in der App.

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

**Neustart.** Mit [getrennten Datenbankrollen](installation-konfiguration.md#getrennte-datenbankrollen) darf die laufende App keine Datenbank anlegen. Das übernimmt dann der nächste Start des Containers. Mit [`OPENBUCH_NEUSTART=true`](installation-konfiguration.md#umgebungsvariablen) bietet OpenBuch ihn nach dem Anlegen als Knopf an, sonst startest du den Container selbst neu. Migriert ein eigener Dienst (`HABEN_MIGRATION=extern`), startest du zuerst ihn und dann die App. Fehlt der Rolle für die Migrationen das Recht, sagt OpenBuch das vor dem Anlegen. Du gibst es ihr einmal: `ALTER ROLE haben CREATEDB;`. Scheitert das Anlegen, etwa weil der Datenträger voll ist, startet OpenBuch trotzdem mit den vorhandenen Firmen. Der Grund steht unter **Firmen verwalten**, und **Erneut versuchen** setzt den Auftrag fort.

**Störungen.** Antwortet die Datenbank einer Firma nicht, laufen die anderen weiter; im Umschalter steht sie als „nicht erreichbar“. Fehlt sie beim Start ganz, startet OpenBuch nicht und nennt ihren Namen. Eine leere legt es nie an ihre Stelle: Spiel ein [Backup](installation-wiederherstellen.md) ein oder gib der Datenbank ihren Namen zurück.

**Verbindungen.** Je weiterer Firma und für die Zentrale öffnet OpenBuch höchstens 5 Verbindungen und schließt sie nach 20 Sekunden Ruhe, für die erste Firma bis zu 21. Das Datenbank-Image nimmt 200 an, das reicht für rund 30 Firmen. Einen eigenen Wert für `max_connections` lässt es stehen. Betreibst du PostgreSQL selbst, gilt dort meist 100, also rund 12 Firmen: `ALTER SYSTEM SET max_connections = 200;`, dann PostgreSQL neu starten.

**Backup.** Der Backup-Container sichert alle Datenbanken, auch archivierte, in denselben Stand: die erste wie bisher, jede weitere unter `firmen/<Datenbank>/`. Der Test-Restore prüft jede. Aktualisiere den Backup-Container zusammen mit der App, ein älterer sichert nur die erste Firma. Beim [Wiederherstellen](installation-wiederherstellen.md#wiederherstellen) ersetzt ein Stand alle Firmen gemeinsam. Eine Firma, die es im Stand noch nicht gab, bleibt unter einem Namen mit Zeitstempel in der Datenbank liegen. **Prüfung und Betrieb** zeigt den Backup-Stand in jeder Firma, das Ziel und die Meldungen der Installation nur in der ersten.

**Umgebung.** Der [E-Mail-Zugang der Instanz](installation-konfiguration.md#e-mail-zugang-der-instanz) (`HABEN_MAIL_…`) und die eBay-Angaben gelten nur für die erste Firma. Jede weitere trägt ihren E-Mail-Versand und ihre Zugänge in den Einstellungen ein, sonst gingen ihre Rechnungen unter fremdem Namen hinaus. Der [Systemversand](installation-konfiguration.md#systemversand) (`HABEN_SYSTEM_…`) gehört der Installation: Er schickt die E-Mails zu den Zugängen aller Firmen und, wo ein eigener Versand fehlt, Fristen und Prüfwert an deren Inhaber.

**Befehle.** `HABEN_FIRMA=<Kürzel>` wählt die Firma für `haben status`, `haben kennzeichen`, `haben export` und den Import. `haben dateien-aufraeumen` und `haben dateien-umstellen` gehen alle Firmen durch.

**API, MCP und CardDAV.** Ein Token gehört zu der Firma, in der du es anlegst. Mit mehreren Firmen steht ihr Kürzel in der Adresse, etwa `https://openbuch.example.de/f/werkstatt/api/v1`. Ohne Kürzel antwortet die erste Firma, damit bestehende Anbindungen weiterlaufen. Fürs [Adressbuch am Handy](adressbuch.md#einrichten) ist es `openbuch.example.de/f/werkstatt/api/carddav/`.

## Zurück zu einer älteren Version

Eine Version, die nur eine Firma kennt, sucht Konten und Passwörter in der Datenbank der ersten Firma. Mit der zweiten Firma sind sie in die Zentrale umgezogen. Deshalb geht es nur mit dem Backup von vor dem Umzug zurück, nie mit dem älteren Image allein.

Mit dem [Schnellstart](schnellstart.md#aktualisieren) macht das `./openbuch.sh zurueck`. Datenbanken, die der Stand nicht kennt, bekommen einen Namen mit Zeitstempel und bleiben liegen. Von Hand spielst du den Stand wie unter [Update zurücknehmen](installation-updates.md#update-zurücknehmen) mit dem aktuellen Backup-Image ein, das benennt sie genauso um.

Lief die ältere Version doch schon neben der Zentrale, stehen neuere Anmeldungen in der ersten Datenbank als in der Zentrale. Die aktuelle Version startet dann nicht, damit kein Passwort verloren geht. So geht es weiter:

1. Sichere den Stand mit dem Backup-Container, so wie er jetzt ist.
2. Entscheide, welche Zugänge gelten. Gelten die aus der Zentrale, spielst du das letzte Backup aus der Zeit mit mehreren Firmen ein. Was die ältere Version seitdem gebucht hat, fehlt darin und steht nur in der Sicherung aus Schritt 1.
3. Gelten die aus der ersten Firma, gibst du `haben_zentrale` auf dem Datenbankserver einen anderen Namen, etwa `ALTER DATABASE haben_zentrale RENAME TO haben_zentrale_alt;`, und startest OpenBuch. Es arbeitet dann mit der ersten Firma allein. Die Datenbanken der weiteren Firmen bleiben liegen, sind aber nicht mehr eingetragen.

[Zurück zur Übersicht](ueberblick.md)
