---
title: "OpenBuch mit einem Befehl installieren"
description: >-
  OpenBuch auf einem Linux-Server oder Mac mit einem Befehl einrichten: mit Domain, nur im eigenen Netz oder nur auf
  einem Rechner. Dazu Updates mit automatischem Rückweg und das Notfallblatt.
---

# Schnellstart

Ein Befehl richtet OpenBuch ein: auf einem Linux-Server oder auf einem Mac mit Docker Desktop oder OrbStack, mit Intel-, AMD- oder ARM-Prozessor. Fehlt Docker auf dem Server, bietet der Befehl an, es zu installieren.

```sh
curl -fsSL https://raw.githubusercontent.com/codextde/openbuch/main/deploy/einrichten.sh | sh
```

Er fragt nur, unter welcher Domain OpenBuch laufen soll. Den Rest macht er selbst: Schlüssel erzeugen, Datenbank mit eingeschränkter Rolle anlegen, starten, warten, bis alles antwortet. Am Ende steht ein Link, unter dem du dein Konto anlegst. Der Einrichtungscode steckt schon darin.

Ruf den Befehl ruhig noch einmal auf, etwa nach einem Abbruch: Vorhandene Schlüssel und Daten bleiben.

In den übrigen Seiten der Doku heißt das Programm oft „Haben“. So heißt das Original, auf dem OpenBuch aufbaut; die Anleitungen gelten genauso.

## Wo es laufen kann

| Antwort | Für wen | Adresse |
| --- | --- | --- |
| `buch.firma.de` | Zugriff von überall. Die Domain zeigt auf den Server, die Ports 80 und 443 sind offen | `https://buch.firma.de`, das Zertifikat kommt von Let's Encrypt |
| `netz` | Alle Geräte im Heim oder Büro, nichts davon im Internet | `https://<rechnername>.local`, mit eigenem [Zertifikat](#zertifikat-installieren) |
| `lokal` | Nur dieser eine Rechner, oder zum Ausprobieren | `http://localhost:3000` |

Passkeys hängen an der Adresse. Überleg dir deshalb vorher, wo OpenBuch laufen soll; wechselst du später, legst du sie neu an.

Ohne Rückfragen, etwa aus einem Skript, gibst du die Antwort mit:

```sh
curl -fsSL https://raw.githubusercontent.com/codextde/openbuch/main/deploy/einrichten.sh | sh -s -- --domain buch.firma.de
```

`--netz` nimmt den Namen des Rechners, `--netz buero.fritz.box` einen eigenen, `--lokal` nur diesen Rechner. `--netz` braucht einen Rechner hinter einem Router: Hat er selbst eine Adresse im Internet, bricht der Befehl ab. Dazu gibt es `--ordner`, `--version` und `--ohne-fragen`; `--help` zeigt alle.

Läuft der Befehl ohne Terminal, etwa in einem Automatismus mit Protokoll, stehen Schlüssel und Einrichtungslink nicht in der Ausgabe. Beides zeigen danach `./openbuch.sh notfallblatt` und `./openbuch.sh link`.

Was in deiner Shell gesetzt ist, etwa `ANTHROPIC_API_KEY`, gilt nicht für OpenBuch. Es zählt nur, was in `.env` steht.

Läuft auf dem Server schon ein Webserver oder Reverse Proxy, meldet der Befehl die belegten Ports. Dann richtest du OpenBuch [von Hand dahinter](installation-reverse-proxy.md#eigener-reverse-proxy) ein.

## Notfallblatt

Beim Einrichten zeigt der Befehl einmal die Schlüssel, ohne die ein Backup nicht lesbar ist, und fragt, ob du sie gespeichert hast. Leg sie in den Passwortmanager oder druck sie aus. Sie stehen nur in der Datei `.env` auf diesem Rechner; geht er verloren, kann sie niemand ersetzen.

Noch einmal zeigen: `./openbuch.sh notfallblatt`. Kommt später ein Schlüssel dazu, etwa für [verschlüsselte Belegdateien](installation-konfiguration.md#belegdateien-verschlüsseln), erinnern `start` und `status`, bis du auch ihn gespeichert hast.

## Im Alltag

Alles liegt in einem Ordner, `~/openbuch` oder als root `/opt/openbuch`. Dort:

| Befehl | |
| --- | --- |
| `./openbuch.sh status` | Version, Adresse, Container, letztes Backup |
| `./openbuch.sh sichern` | Jetzt ein Backup machen. Von selbst läuft es jeden Tag um 03:15 Uhr |
| `./openbuch.sh update` | [Aktualisieren](#aktualisieren) |
| `./openbuch.sh stop` und `start` | Anhalten und wieder starten |

Die Backups liegen verschlüsselt im Ordner `sicherung`. Kopier ihn regelmäßig auf ein zweites Gerät oder lass OpenBuch [direkt dorthin sichern](installation-backup-ziel.md#repository-auf-einem-zweiten-system); auf derselben Festplatte hilft ein Backup nicht gegen ihren Ausfall.

Weitere [Einstellungen](installation-konfiguration.md#umgebungsvariablen) wie E-Mail oder KI trägst du in `.env` ein, eigene Änderungen an den Containern in `compose.override.yml`. Danach `./openbuch.sh start`. `compose.yml` und die anderen Dateien ersetzt jedes Update.

## Aktualisieren

```sh
./openbuch.sh update
```

1. Die neue Version laden, während die alte weiterläuft.
2. OpenBuch anhalten und ein Backup machen. Ab jetzt ist es ein paar Minuten nicht erreichbar.
3. Die neue Version starten und warten, bis sie antwortet.

Antwortet sie nicht, geht der Befehl von selbst zurück: Die alte Version startet mit genau den Daten von eben. Verloren geht nichts, weil zwischen Backup und Rückweg niemand arbeiten konnte. Der Grund steht dann in `update-fehler.log`.

Bricht auch der Rückweg ab, etwa weil die Festplatte voll ist, bleibt OpenBuch aus: Die alte Version darf nicht mit den Daten der neuen laufen. `./openbuch.sh zurueck` geht ihn dann zu Ende.

Merkst du erst später, dass dir die neue Version nicht passt, hilft ebenfalls `./openbuch.sh zurueck`. Dabei fehlt alles, was du seit dem Update erfasst hast. Den Stand davor sichert der Befehl noch einmal und nennt am Ende, wie du dorthin zurückkommst. Das geht mit dem jeweils letzten Update.

Ob es eine neue Version gibt, steht unter **Einstellungen › Prüfung und Betrieb › Version**. Die App selbst kann das Update nicht starten: Dafür bräuchte sie Zugriff auf Docker und damit auf den ganzen Server.

## Zertifikat installieren

Nur für `netz`. Browser vertrauen einer Seite im eigenen Netz nicht von allein, und ohne dieses Vertrauen gibt es keine Passkeys. Deshalb installierst du auf jedem Gerät einmal das Zertifikat deiner Installation. Darin steht, dass es nur für Webserver unter diesem Namen und den Namen darunter gilt, nicht für andere Domains und nicht für IP-Adressen. Aktuelle Browser und Betriebssysteme halten sich daran. Installier es trotzdem nur auf Geräten, die OpenBuch brauchen: Der Schlüssel dazu liegt auf dem Rechner mit OpenBuch, und wer ihn stiehlt, könnte sich als diese Seite ausgeben.

Öffne auf dem Gerät `http://<rechnername>.local/zertifikat.crt` und vergleiche den Fingerabdruck mit dem, den der Befehl beim Einrichten gezeigt hat.

- **iPhone und iPad:** Laden erlauben, dann **Einstellungen › Geladenes Profil › Installieren**. Danach unter **Allgemein › Info › Zertifikatsvertrauenseinstellungen** einschalten.
- **Mac:** Datei öffnen, in den Schlüsselbund **Anmeldung** legen. Dort doppelklicken und unter **Vertrauen** auf „Immer vertrauen“ stellen.
- **Windows:** Datei öffnen, **Zertifikat installieren › Aktueller Benutzer › Alle Zertifikate in folgendem Speicher › Vertrauenswürdige Stammzertifizierungsstellen**.
- **Android:** **Einstellungen › Sicherheit › Weitere Sicherheitseinstellungen › Zertifikat installieren › CA-Zertifikat**, dann die geladene Datei wählen.
- **Firefox** auf dem Computer: **Einstellungen › Datenschutz & Sicherheit › Zertifikate anzeigen › Zertifizierungsstellen › Importieren**.

Namen mit `.local` finden Apple-Geräte, Windows und neuere Android-Geräte von allein, wenn der Rechner sie bekannt gibt. Ein Mac tut das immer, ein Linux-Server mit `avahi-daemon` (`sudo apt install avahi-daemon`). Mit einer FRITZ!Box geht auch `<rechnername>.fritz.box`.

Von unterwegs erreichst du OpenBuch so über ein VPN in dein Netz. Willst du ohne eigenes Zertifikat auskommen, nimm eine Domain.

## Auf einen neuen Rechner

1. OpenBuch dort unter derselben Adresse einrichten.
2. Die Schlüssel vom Notfallblatt in `.env` eintragen.
3. Den gesicherten Ordner `sicherung` an die Stelle des neuen legen.
4. `./openbuch.sh wiederherstellen`

## Deinstallieren

Erst alles sichern, was du aufbewahren musst: Belege und Bücher 8 und 10 Jahre (§ 147 Abs. 3 AO), etwa als [Jahresarchiv](exporte-jahresarchiv.md#jahresexport). Dann löscht `docker compose down -v` im Ordner von OpenBuch die Container **mit allen Daten**, der Ordner `sicherung` bleibt.

## Andere Wege

[Docker Compose von Hand und Podman](installation.md), [Synology](synology.md), [TrueNAS](truenas.md), [Unraid](unraid.md), [Coolify](coolify.md), [Plesk](plesk.md), [Kubernetes](kubernetes.md). Diese Vorlagen und der eine Befehl nutzen dieselben Images.
