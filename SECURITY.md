# Sicherheit

## Unterstützte Versionen

Sicherheitsfixes gibt es nur für das neueste Release. Bitte vor einer Meldung auf die neueste Version aktualisieren,
wie unter [Aktualisieren](docs/schnellstart.md#aktualisieren) beschrieben.

| Version | Unterstützt |
| --- | --- |
| [neuestes Release](https://github.com/codextde/openbuch/releases/latest) | ja |
| ältere Releases | nein |

## Eine Lücke melden

Bitte **kein öffentliches Issue** für ein Sicherheitsproblem. Melde es privat über GitHub:
[Security › Report a vulnerability](https://github.com/codextde/openbuch/security/advisories/new). Steckt die Lücke
auch im Original, geben wir sie vertraulich an [Haben](https://github.com/Speicherstadt/haben/security) weiter.

Eine gute Meldung nennt die Version (steht unten in der Navigation), wie sich das Problem nachstellen lässt und was
ein Angreifer damit erreicht. Keine echten Belegdaten, Steuernummern, IBANs oder Zugangsdaten mitschicken. Wir bestätigen
die Meldung, arbeiten den Fix in einem privaten Security Advisory aus und veröffentlichen es mit dem Release, das ihn
behebt.

OpenBuch verwaltet Buchhaltungsdaten, ELSTER-Zertifikate und Bankzugänge. Besonders wichtig sind deshalb Lücken bei
Anmeldung und Rechten, beim Schutz festgeschriebener Daten (GoBD-Sperren, Audit-Log), bei gespeicherten Geheimnissen
und bei der Übermittlung an ELSTER.

Probleme in PostgreSQL, Caddy, ERiC oder anderen eingebundenen Programmen gehören zu diesen Projekten; macht erst die
Konfiguration von OpenBuch in `deploy/` sie ausnutzbar, bitte hier melden.

## Getrennte Datenbankrollen

Bei [getrennten Rollen](docs/installation-konfiguration.md#getrennte-datenbankrollen) verwendet die laufende App eine eigene Anmeldung ohne Eigentümer- oder Administrationsrechte. Nur der Migrationsschritt verwendet die Eigentümerverbindung und vergibt anschließend die benötigten Rechte neu. Die mitgelieferten Container-Startskripte geben deren private Verbindungsadresse nicht an den Server weiter. Bestehende Installationen mit einer Adresse bleiben nutzbar; **Einstellungen › Prüfung und Betrieb › Datenbankzugriff** zeigt die tatsächlich wirksamen Rechte.

Die Trennung verhindert, dass die App Sperr-Trigger abschaltet, Anwendungsobjekte per DDL verändert oder an den Triggern vorbei ins Audit-Log und in die Siegel schreibt. Erlaubte Datenänderungen prüfen weiterhin die vorhandenen Trigger. Sie schützt nicht gegen den Betreiber mit Server- oder Eigentümerzugang; dafür bleiben Prüfwerte außerhalb des Servers und Backups erforderlich.

## Abhängigkeiten aktuell halten

Die Versionen der Abhängigkeiten legt `bun.lock` fest, Images installieren mit `bun install --frozen-lockfile` genau
diese. Neue Versionen und Fixes übernehmen wir aus Haben, das sie mit Renovate und der OSV-Datenbank aktuell hält. Ein
Fix erreicht eine Installation mit dem nächsten Release von OpenBuch.
