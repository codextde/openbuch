#!/bin/sh
# Bedient eine Installation von deploy/einrichten.sh und liegt danach in deren Ordner (docs/schnellstart.md).
# Alles hier lässt sich nach einem Abbruch noch einmal aufrufen.
set -eu
umask 077
cd -P -- "$(dirname -- "$0")"

# Diese Zeile lesen auch einrichten.sh und openbuch.sh einer älteren Version: Neue Dateien kommen so mit
VORLAGEN="compose.yml compose.openbuch.yml compose.lokal.yml compose.netz.yml"
QUELLE=${OPENBUCH_QUELLE:-https://raw.githubusercontent.com/codextde/openbuch}
RELEASES=https://github.com/codextde/openbuch/releases
DOKU=https://github.com/codextde/openbuch/blob/main/docs
WARTEN=${OPENBUCH_WARTEN:-900}

hilfe() {
  cat <<'E'
Aufruf: ./openbuch.sh <Befehl>

  start               starten und warten, bis OpenBuch antwortet
  stop                anhalten; alle Daten bleiben
  status              Version, Adresse, Container und letztes Backup
  sichern             jetzt ein Backup machen
  update [x.y.z]      Backup, neue Version laden, starten, prüfen; klappt es nicht, von selbst zurück
  zurueck             das letzte Update zurücknehmen, mit den Daten von davor
  wiederherstellen    Datenbank und Belege aus dem letzten Backup holen, oder aus einem bestimmten (Kennung dahinter)
  notfallblatt        die drei Schlüssel zeigen, ohne die kein Backup lesbar ist
E
}

sag() { printf '%s\n' "$*"; }
schritt() { printf '\n→ %s\n' "$*"; }
fehler() {
  printf '\nFehler: %s\n' "$*" >&2
  exit 1
}

# Docker als der angemeldete Nutzer, sonst über sudo
docker_finden() {
  command -v docker > /dev/null 2>&1 || fehler "Docker fehlt auf diesem Rechner."
  DOCKER=docker
  docker info > /dev/null 2>&1 && return 0
  if [ "$(id -u)" != 0 ] && command -v sudo > /dev/null 2>&1 && [ "$(uname -s)" = Linux ]; then
    DOCKER="sudo docker"
    $DOCKER info > /dev/null 2>&1 && return 0
  fi
  fehler "Docker antwortet nicht. Läuft es? Auf dem Mac Docker Desktop oder OrbStack starten, auf dem Server: sudo systemctl start docker"
}
# Ohne Eingabe: exec und run läsen sonst die Antworten mit, die für eine spätere Rückfrage gedacht sind
dc() { $DOCKER compose --progress quiet "$@" < /dev/null; }

# wert NAME [Datei]: eine Zeile aus .env; $ steht dort nur in MIGRATION_DATABASE_URL, das Compose selbst auflöst
wert() { sed -n "s/^$1=//p" "${2:-.env}" | tail -n 1; }

# setzen NAME WERT [Datei]: über eine zweite Datei, damit ein Abbruch keine halbe .env hinterlässt
setzen() {
  datei=${3:-.env}
  NAME=$1 WERT=$2 awk 'BEGIN { n = ENVIRON["NAME"]; w = ENVIRON["WERT"] }
    index($0, n "=") == 1 { if (!da) print n "=" w; da = 1; next }
    { print }
    END { if (!da) print n "=" w }' "$datei" > "$datei.neu"
  chmod 600 "$datei.neu"
  mv "$datei.neu" "$datei"
}

adresse() {
  case "$(wert OPENBUCH_ART)" in
    lokal) printf 'http://localhost:%s' "$(wert OPENBUCH_PORT)" ;;
    *) printf 'https://%s' "$(wert DOMAIN)" ;;
  esac
}

# Ein Befehl zur Zeit. Die Sperre eines abgebrochenen Laufs gilt nicht mehr, wenn sein Prozess weg ist
sperren() {
  if ! mkdir .sperre 2> /dev/null; then
    alt=$(cat .sperre/pid 2> /dev/null || true)
    if [ -n "$alt" ] && kill -0 "$alt" 2> /dev/null; then fehler "Hier läuft schon ein Befehl (Prozess $alt)."; fi
    rm -rf .sperre
    mkdir .sperre 2> /dev/null || fehler "Hier läuft schon ein Befehl."
  fi
  echo $$ > .sperre/pid
  trap 'rm -rf .sperre' EXIT
  trap 'exit 130' INT TERM HUP
}

datenbank_bereit() {
  dc up -d db || return 1
  seit=$(date +%s)
  until dc exec -T db pg_isready -q -U haben -d haben > /dev/null 2>&1; do
    [ $(($(date +%s) - seit)) -lt "$WARTEN" ] || return 1
    sleep 1
  done
}

# Die eingeschränkte Rolle, mit der die App arbeitet (docs/installation-konfiguration.md, „Getrennte Datenbankrollen“)
rolle_anlegen() {
  url=$(wert DATABASE_URL)
  case "$url" in postgres://haben_app:*@db:5432/haben) ;; *) return 0 ;; esac
  passwort=${url#postgres://haben_app:}
  passwort=${passwort%%@*}
  case "$passwort" in *[!0-9A-Za-z]* | '') fehler "Das Passwort in DATABASE_URL (.env) darf nur Buchstaben und Ziffern haben." ;; esac
  $DOCKER compose exec -T db psql -X -q -U haben -d haben -v ON_ERROR_STOP=1 > /dev/null <<E
SET log_min_error_statement = panic;
SELECT 'CREATE ROLE haben_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE'
  WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'haben_app') \gexec
ALTER ROLE haben_app PASSWORD '$passwort';
E
}

# Wartet, bis die App antwortet. Startet sie dreimal neu, kommt sie nicht mehr: gleich melden statt bis zum Ende warten
app_gesund() {
  id=$(dc ps -aq app)
  [ -n "$id" ] || return 1
  vorher=$($DOCKER inspect -f '{{.RestartCount}}' "$id")
  seit=$(date +%s)
  until dc exec -T app bun -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))" > /dev/null 2>&1; do
    neustarts=$($DOCKER inspect -f '{{.RestartCount}}' "$id" 2> /dev/null) || return 1
    [ $((neustarts - vorher)) -lt 3 ] || return 1
    [ $(($(date +%s) - seit)) -lt "$WARTEN" ] || return 1
    sleep 2
  done
}

hochfahren() {
  datenbank_bereit && rolle_anlegen && dc up -d --remove-orphans && app_gesund
}

konto_da() { [ "$(dc exec -T db psql -X -At -U haben -d haben -c 'SELECT count(*) FROM "user"' 2> /dev/null)" != 0 ]; }

willkommen() {
  [ "$(wert OPENBUCH_ART)" != netz ] || netz_hinweis
  sag ""
  if konto_da; then
    sag "OpenBuch läuft: $(adresse)"
  else
    sag "OpenBuch läuft. Öffne diesen Link und lege dein Konto an:"
    sag ""
    sag "  $(adresse)/setup#code=$(wert HABEN_SETUP_CODE)"
    sag ""
    sag "Der Link gilt, bis es das erste Konto gibt. Gib ihn nicht weiter."
  fi
}

netz_hinweis() {
  sag ""
  sag "Auf jedem Gerät zuerst einmal http://$(wert DOMAIN)/zertifikat.crt öffnen und das Zertifikat installieren,"
  sag "sonst warnt der Browser, und Passkeys gehen nicht. Schritt für Schritt: $DOKU/schnellstart.md#zertifikat-installieren"
  abdruck=$(dc exec -T caddy cat /data/openbuch/stelle.crt 2> /dev/null | openssl x509 -noout -fingerprint -sha256 2> /dev/null | sed 's/.*=//') || true
  [ -z "${abdruck:-}" ] || sag "Fingerabdruck (SHA-256) zum Vergleichen: $abdruck"
}

starten() {
  # Ein Update, das beim Austausch der Dateien abbrach, erst zu Ende bringen
  if [ -f .vorher/offen ] && [ -f .neu/.env ]; then vorlagen_einsetzen .neu; fi
  schritt "Starte OpenBuch $(wert OPENBUCH_VERSION)"
  if ! hochfahren; then
    dc logs --tail 40 app >&2 || true
    if [ -f .vorher/offen ]; then fehler "OpenBuch antwortet nicht. Zurück zur Version vor dem Update: ./openbuch.sh zurueck"; fi
    fehler "OpenBuch antwortet nicht. Der Grund steht in den Zeilen darüber; Hilfe: $DOKU/installation-probleme.md"
  fi
  rm -rf .neu .vorher/offen
  willkommen
}

letztes_backup() {
  dc exec -T db psql -X -At -U haben -d haben -c \
    "SELECT to_char(max(at) AT TIME ZONE 'Europe/Berlin', 'DD.MM.YYYY HH24:MI') FROM backup_status WHERE ok AND kind = 'backup'" 2> /dev/null || true
}

status() {
  sag "Version:         $(wert OPENBUCH_VERSION)"
  sag "Adresse:         $(adresse)"
  stand=$(letztes_backup)
  sag "Letztes Backup:  ${stand:-noch keines} (Ordner sicherung)"
  [ -n "$(wert OPENBUCH_NOTFALLBLATT)" ] || sag "Notfallblatt:    noch nicht bestätigt, siehe ./openbuch.sh notfallblatt"
  [ ! -f .vorher/offen ] || sag "Update:          unterbrochen, weiter mit ./openbuch.sh start oder zurück mit ./openbuch.sh zurueck"
  sag ""
  dc ps -a --format 'table {{.Service}}\t{{.Status}}'
}

# Ein Backup mit seiner Kennung in $kennung. Weitere Argumente gehen an docker compose exec
sicherung() {
  datenbank_bereit && dc up -d --no-deps backup || return 1
  ausgabe=$(dc exec -T "$@" backup backup.sh 2>&1) || { sag "$ausgabe" >&2; return 1; }
  kennung=$(printf '%s\n' "$ausgabe" | sed -n 's/^Snapshot \([0-9a-f]\{8\}\):.*/\1/p' | tail -n 1)
  [ -n "$kennung" ] || { sag "$ausgabe" >&2; return 1; }
}

kennungen() { tr '{' '\n' | sed -n 's/.*"short_id":"\([0-9a-f]*\)".*/\1/p'; }

# Das Aufräumen nach jedem Backup behält je Tag und Tag-Gruppe nur den letzten Stand: Ohne eigenen Tag wäre der Stand vor
# dem Update nach dem nächsten Backup desselben Tages weg. restic vergibt dabei eine neue Kennung
vor_update_kennzeichnen() {
  dc exec -T backup restic tag --add haben-vor-update "$kennung" > /dev/null || return 1
  kennung=$(dc exec -T backup restic snapshots --tag haben-vor-update --json | kennungen | tail -n 1)
  [ -n "$kennung" ]
}

neueste_version() {
  ziel=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$RELEASES/latest" 2> /dev/null) || return 1
  case "$ziel" in */tag/v*) printf '%s' "${ziel##*/tag/v}" ;; *) return 1 ;; esac
}

ist_version() { printf '%s' "$1" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?'; }

# aelter A B: Ist A älter als B? Ein Release Candidate ist älter als die fertige Version
aelter() {
  awk -v a="$1" -v b="$2" '
    function zahl(v, t, n) { n = split(v, t, /[.]|-rc[.]/); return sprintf("%08d%08d%08d%08d", t[1], t[2], t[3], n > 3 ? t[4] : 99999999) }
    BEGIN { exit !(zahl(a) < zahl(b)) }'
}

vorlage_laden() {
  curl -fsSL -o ".neu/$2" "$QUELLE/v$1/deploy/$2" || fehler "$2 der Version $1 lässt sich nicht laden. Gibt es sie unter $RELEASES?"
}

# Die Dateien einer Version nach .neu/, samt .env mit der neuen Nummer: eine vollständige zweite Installation, noch ohne
# Start. Welche Dateien dazugehören, sagt das openbuch.sh der neuen Version
vorlagen_laden() {
  rm -rf .neu && mkdir .neu
  vorlage_laden "$1" openbuch.sh
  for f in $(sed -n 's/^VORLAGEN="\(.*\)"$/\1/p' .neu/openbuch.sh); do vorlage_laden "$1" "$f"; done
  chmod 700 .neu/openbuch.sh
  cp compose.override.yml .neu/
  cp .env .neu/.env
  setzen OPENBUCH_VERSION "$1" .neu/.env
}

# Die .env kommt zuletzt: Erst mit ihr gilt die andere Version
vorlagen_einsetzen() {
  for f in "$1"/*.yml "$1"/*.sh "$1"/.env; do
    ziel=${f##*/}
    [ "$ziel" = compose.override.yml ] || { cp -p "$f" "$ziel.einsatz" && mv "$ziel.einsatz" "$ziel"; }
  done
}

# Dateien und Daten von vor dem Update. Der Stand stammt von der angehaltenen App, dazwischen ging nichts verloren
zurueckholen() {
  dc stop app > /dev/null 2>&1 || true
  vorlagen_einsetzen .vorher
  datenbank_bereit || return 1
  printf 'ja\n' | $DOCKER compose --progress quiet run --rm -T restore "$(cat .vorher/stand)" || return 1
  hochfahren || return 1
  rm -rf .vorher
}

aktualisieren() {
  [ ! -f .vorher/offen ] || fehler "Das letzte Update wurde unterbrochen. Weiter mit ./openbuch.sh start oder zurück mit ./openbuch.sh zurueck"
  alt=$(wert OPENBUCH_VERSION)
  neu=${1:-}
  if [ -z "$neu" ]; then
    neu=$(neueste_version) || fehler "Die neueste Version lässt sich nicht ermitteln. Mit Nummer: ./openbuch.sh update x.y.z"
  fi
  neu=${neu#v}
  ist_version "$neu" || fehler "Keine Version: $neu (erwartet x.y.z)"
  if [ "$neu" = "$alt" ]; then
    sag "OpenBuch $alt ist schon die gewünschte Version."
    return 0
  fi
  if aelter "$neu" "$alt"; then
    fehler "$neu ist älter als $alt. Die Datenbank geht nur mit einem Backup zurück: ./openbuch.sh zurueck"
  fi

  schritt "Lade OpenBuch $neu"
  vorlagen_laden "$neu"
  (cd .neu && $DOCKER compose pull < /dev/null) || fehler "Die Images von $neu lassen sich nicht laden. Es ist nichts geändert, $alt läuft weiter."

  schritt "Sichere den Stand von $alt (OpenBuch ist bis zum Ende des Updates nicht erreichbar)"
  dc stop app
  # Die Jahresarchive kommen aus der laufenden App, die hier steht; der Test-Restore gehört zum nächtlichen Lauf
  if ! { sicherung -e BACKUP_EXPORT=false -e RESTORE_CHECK_DAYS=0 && vor_update_kennzeichnen; }; then
    dc up -d || true
    fehler "Das Backup ist fehlgeschlagen, deshalb kein Update. $alt läuft weiter, es ist nichts geändert."
  fi
  davor=$(cat .vorher/version 2> /dev/null || true)
  rm -rf .vorher .vorher.neu && mkdir .vorher.neu
  for f in $VORLAGEN openbuch.sh .env; do cp -p "$f" .vorher.neu/; done
  printf '%s' "$kennung" > .vorher.neu/stand
  printf '%s' "$alt" > .vorher.neu/version
  touch .vorher.neu/offen
  mv .vorher.neu .vorher
  sag "Backup $kennung"

  schritt "Starte OpenBuch $neu"
  vorlagen_einsetzen .neu
  if hochfahren; then
    rm -rf .neu .vorher/offen update-fehler.log
    # Behalten: die neue und die vorige Version, für den Weg zurück
    if [ -n "$davor" ] && [ "$davor" != "$alt" ] && [ "$davor" != "$neu" ]; then
      for i in openbuch openbuch-db openbuch-backup; do
        $DOCKER image rm "$(registry)/$i:$davor" > /dev/null 2>&1 || true
      done
    fi
    sag ""
    sag "Fertig: OpenBuch $neu läuft unter $(adresse)"
    return 0
  fi

  dc logs --tail 200 app > update-fehler.log 2>&1 || true
  sag ""
  tail -n 15 update-fehler.log
  schritt "OpenBuch $neu startet nicht. Zurück zu $alt mit den Daten von eben"
  rm -rf .neu
  zurueckholen || fehler "Der Weg zurück ist auch fehlgeschlagen. Das Backup $(cat .vorher/stand) liegt im Ordner sicherung, nichts davon ist verloren. Noch einmal: ./openbuch.sh zurueck"
  sag ""
  sag "OpenBuch $alt läuft wieder, mit allen Daten. Das Update auf $neu hat nicht geklappt."
  sag "Der Grund steht in update-fehler.log. Melden: https://github.com/codextde/openbuch/issues"
  exit 1
}

registry() {
  r=$(wert OPENBUCH_REGISTRY)
  printf '%s' "${r:-ghcr.io/codextde}"
}

ja_tippen() {
  printf '%s ' "$1"
  antwort=
  read -r antwort || true
  [ "$antwort" = ja ]
}

zuruecknehmen() {
  [ -s .vorher/stand ] || fehler "Hier gibt es kein Update, das sich zurücknehmen lässt."
  alt=$(cat .vorher/version)
  stand=$(cat .vorher/stand)
  sag "Zurück zu OpenBuch $alt mit den Daten von vor dem Update (Backup $stand)."
  sag "Alles, was du seitdem erfasst hast, fehlt danach. Vorher sichere ich den heutigen Stand, wenn es geht."
  ja_tippen "Weiter? [ja/nein]" || fehler "Abgebrochen, nichts geändert."

  dc stop app > /dev/null 2>&1 || true
  if sicherung -e BACKUP_EXPORT=false -e RESTORE_CHECK_DAYS=0; then
    sag "Heutiger Stand gesichert: Backup $kennung"
  else
    ja_tippen "Der heutige Stand lässt sich nicht sichern. Trotzdem zurück? [ja/nein]" || { dc up -d; fehler "Abgebrochen, die Daten sind unverändert."; }
  fi
  zurueckholen || fehler "Der Weg zurück ist fehlgeschlagen. Backup $stand liegt im Ordner sicherung. Noch einmal: ./openbuch.sh zurueck"
  verworfene_kennzeichnen "$stand"
  sag ""
  sag "OpenBuch $alt läuft wieder unter $(adresse)"
}

# Stände nach dem eingespielten passen nicht mehr zur Hash-Kette der Datenbank und bekommen den Tag haben-verworfen, sonst
# meldet jeder Test-Restore eine Abweichung (docs/installation-backup.md, „Wenn der Vergleich abweicht“)
verworfene_kennzeichnen() {
  spaeter=$(dc exec -T backup restic snapshots --tag haben --json 2> /dev/null | kennungen | awk -v s="$1" 'da { print } $0 == s { da = 1 }') || true
  # shellcheck disable=SC2086 # eine Kennung je Wort
  [ -z "$spaeter" ] || dc exec -T backup restic tag --set haben-verworfen $spaeter > /dev/null || true
}

wiederherstellen() {
  schritt "Stelle Datenbank und Belege aus dem Backup wieder her"
  dc stop app > /dev/null 2>&1 || true
  datenbank_bereit || fehler "Die Datenbank startet nicht."
  if [ -t 0 ]; then ohne_terminal=; else ohne_terminal=-T; fi
  $DOCKER compose --progress quiet run --rm $ohne_terminal restore "${1:-latest}" || fehler "Nicht wiederhergestellt. Weiter mit dem bisherigen Stand: ./openbuch.sh start"
  starten
  [ -z "${1:-}" ] || verworfene_kennzeichnen "$1"
}

notfallblatt() {
  cat <<E

============================================================
 Notfallblatt für OpenBuch           $(date +%d.%m.%Y)
============================================================

 Adresse:   $(adresse)
 Ordner:    $(pwd)
 Version:   $(wert OPENBUCH_VERSION)

 ENCRYPTION_KEY=$(wert ENCRYPTION_KEY)
 AUTH_SECRET=$(wert AUTH_SECRET)
 RESTIC_PASSWORD=$(wert RESTIC_PASSWORD)

 Ohne diese drei Schlüssel ist jedes Backup wertlos. Bewahre
 sie außerhalb dieses Rechners auf: im Passwortmanager oder
 ausgedruckt bei deinen Unterlagen. Niemand kann sie ersetzen.

 Neuer Rechner: OpenBuch unter derselben Adresse einrichten,
 diese drei Werte in die Datei .env eintragen, den gesicherten
 Ordner sicherung an die Stelle des neuen legen, dann
 ./openbuch.sh wiederherstellen
============================================================
E
}

[ -f .env ] && [ -f compose.yml ] || fehler "Hier liegt keine Installation von OpenBuch ($(pwd)). Neu einrichten: $DOKU/schnellstart.md"

case "${1:-}" in
  start | stop | sichern | update | zurueck | wiederherstellen) docker_finden && sperren ;;
  status) docker_finden ;;
esac
case "${1:-}" in
  start) starten ;;
  stop) dc stop ;;
  status) status ;;
  sichern)
    schritt "Sichere Datenbank und Belege"
    sicherung || fehler "Das Backup ist fehlgeschlagen."
    sag "Backup $kennung im Ordner $(pwd)/sicherung. Auf einem zweiten Gerät ist es sicherer: $DOKU/installation-backup.md#repository-auf-einem-zweiten-system"
    ;;
  update) aktualisieren "${2:-}" ;;
  zurueck) zuruecknehmen ;;
  wiederherstellen) wiederherstellen "${2:-}" ;;
  notfallblatt) notfallblatt ;;
  *) hilfe ;;
esac
