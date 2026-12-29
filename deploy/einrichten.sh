#!/bin/sh
# Richtet OpenBuch mit einem Befehl ein, auf einem Linux-Server oder einem Mac mit Docker (docs/schnellstart.md):
#
#   curl -fsSL https://raw.githubusercontent.com/codextde/openbuch/main/deploy/einrichten.sh | sh
#
# Fragt nur nach der Domain. Ohne Rückfragen: … | sh -s -- --domain buch.firma.de, --netz oder --lokal
# Noch einmal aufrufen schadet nicht: Vorhandene Schlüssel und Daten bleiben, nur was fehlt, kommt dazu.
#
# Alles steht in Funktionen und startet erst in der letzten Zeile: Bricht der Download ab, passiert nichts.
set -eu
umask 077

QUELLE=${OPENBUCH_QUELLE:-https://raw.githubusercontent.com/codextde/openbuch}
RELEASES=https://github.com/codextde/openbuch/releases
DOKU=https://github.com/codextde/openbuch/blob/main/docs
PROJEKT=${OPENBUCH_PROJEKT:-openbuch}
VERSION=${OPENBUCH_VERSION:-}
ORDNER=${OPENBUCH_ORDNER:-}
ART=
NAME=
OHNE_FRAGEN=

hilfe() {
  cat <<'E'
Aufruf: sh einrichten.sh [Optionen]

  --domain NAME     im Internet unter dieser Domain, HTTPS-Zertifikat von selbst
  --netz [NAME]     nur im Heim- oder Büronetz, etwa --netz buero.local
  --lokal           nur auf diesem Rechner unter http://localhost
  --ordner PFAD     Ordner der Installation (sonst ~/openbuch, als root /opt/openbuch)
  --version x.y.z   feste Version statt der neuesten
  --ohne-fragen     nichts fragen, auch nicht nach Docker und dem Notfallblatt

Ohne Terminal, etwa in einem Protokoll, stehen Schlüssel und Einrichtungslink nicht in der Ausgabe. Beides zeigen
./openbuch.sh notfallblatt und ./openbuch.sh link im Ordner der Installation.
E
}

sag() { printf '%s\n' "$*"; }
schritt() { printf '\n→ %s\n' "$*"; }
fehler() {
  printf '\nFehler: %s\n' "$*" >&2
  exit 1
}

# Bei „curl … | sh“ ist stdin das Skript selbst, Antworten kommen deshalb vom Terminal
frage() {
  printf '%s ' "$1" > /dev/tty
  ANTWORT=
  read -r ANTWORT < /dev/tty || true
}
kann_fragen() { [ -z "$OHNE_FRAGEN" ] && (: < /dev/tty) 2> /dev/null; }

angaben() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --domain) [ $# -ge 2 ] || fehler "--domain braucht einen Namen"; ART=domain; NAME=$2; shift ;;
      --netz)
        ART=netz
        case "${2:-}" in '' | --*) ;; *) NAME=$2; shift ;; esac
        ;;
      --lokal) ART=lokal ;;
      --ordner) [ $# -ge 2 ] || fehler "--ordner braucht einen Pfad"; ORDNER=$2; shift ;;
      --version) [ $# -ge 2 ] || fehler "--version braucht eine Nummer"; VERSION=${2#v}; shift ;;
      --ohne-fragen) OHNE_FRAGEN=ja ;;
      -h | --help | --hilfe) hilfe; exit 0 ;;
      *) hilfe >&2; fehler "Unbekannte Option: $1" ;;
    esac
    shift
  done
}

als_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }

docker_pruefen() {
  if ! command -v docker > /dev/null 2>&1; then
    [ "$(uname -s)" = Linux ] || fehler "Docker fehlt. Installiere Docker Desktop (https://docs.docker.com/desktop/) oder OrbStack, starte es und ruf diesen Befehl noch einmal auf."
    kann_fragen || fehler "Docker fehlt. Installieren: https://docs.docker.com/engine/install/"
    frage "Docker fehlt. Jetzt mit dem Skript von Docker (get.docker.com) installieren? [ja/nein]"
    [ "$ANTWORT" = ja ] || fehler "Ohne Docker geht es nicht. Von Hand: https://docs.docker.com/engine/install/"
    curl -fsSL https://get.docker.com -o "$TEMP/docker.sh" || fehler "Das Skript von Docker lässt sich nicht laden."
    als_root sh "$TEMP/docker.sh" < /dev/null || fehler "Docker ließ sich nicht installieren."
  fi
  DOCKER=docker
  if ! docker info > /dev/null 2>&1; then
    if [ "$(uname -s)" = Linux ] && [ "$(id -u)" != 0 ] && command -v sudo > /dev/null 2>&1; then DOCKER="sudo docker"; fi
    $DOCKER info > /dev/null 2>&1 || fehler "Docker ist installiert, antwortet aber nicht. Starte es und ruf diesen Befehl noch einmal auf."
  fi
  compose=$($DOCKER compose version --short 2> /dev/null) || fehler "Docker Compose fehlt: https://docs.docker.com/compose/install/"
  # Ab 2.24.4 kennt Compose !override (compose.netz.yml)
  printf '%s' "${compose#v}" | awk -F '[.]' '{ exit !($1 > 2 || ($1 == 2 && ($2 > 24 || ($2 == 24 && $3 + 0 >= 4)))) }' ||
    fehler "Docker Compose $compose ist zu alt, nötig ist 2.24.4 oder neuer."
}

# Kleinbuchstaben, ohne https:// und ohne Schrägstrich am Ende
name_putzen() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -e 's|^https*://||' -e 's|/*$||' -e 's|[[:space:]]||g'; }

name_pruefen() {
  if printf '%s' "$1" | grep -Eqx '[0-9.]+|.*:.*'; then
    fehler "$1 ist eine IP-Adresse oder hat einen Port. Passkeys hängen an einem Namen, etwa buch.firma.de oder buero.local."
  fi
  printf '%s' "$1" | grep -Eqx '([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?' ||
    fehler "Kein gültiger Name: $1 (erwartet wird etwas wie buch.firma.de)"
}

rechnername() {
  n=
  if command -v scutil > /dev/null 2>&1; then n=$(scutil --get LocalHostName 2> /dev/null || true); fi
  [ -n "$n" ] || n=$(hostname 2> /dev/null || uname -n)
  printf '%s.local' "$(printf '%s' "${n%%.*}" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')"
}

# Die IPv4-Adresse, mit der dieser Rechner nach außen spricht. Fragt nur die Routen ab, es geht nichts ins Netz
eigene_ipv4() {
  if command -v ip > /dev/null 2>&1; then
    ip -4 route get 1.1.1.1 2> /dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1
  else
    ipconfig getifaddr "$(route -n get default 2> /dev/null | sed -n 's/.*interface: //p')" 2> /dev/null || true
  fi
}

# Privat (RFC 1918), hinter dem NAT des Anbieters (RFC 6598), link-local oder unbekannt: nicht aus dem Internet erreichbar
netz_pruefen() {
  ip=$(eigene_ipv4)
  case "$ip" in
    '' | 10.* | 192.168.* | 172.1[6-9].* | 172.2[0-9].* | 172.3[01].* | 127.* | 169.254.*) return 0 ;;
    100.6[4-9].* | 100.[7-9][0-9].* | 100.1[01][0-9].* | 100.12[0-7].*) return 0 ;;
  esac
  fehler "Dieser Rechner steht mit $ip direkt im Internet, „nur in meinem Netz“ gibt es hier nicht: Jeder käme auf die Seite.
Nimm eine Domain (--domain buch.firma.de) oder einen Rechner hinter deinem Router."
}

wo_laufen() {
  if [ -z "$ART" ]; then
    kann_fragen || fehler "Bitte angeben, wo OpenBuch laufen soll: --domain NAME, --netz oder --lokal"
    cat > /dev/tty <<'E'

Unter welcher Domain soll OpenBuch laufen?

  buch.firma.de   eigene Domain, die auf diesen Rechner zeigt (Ports 80 und 443 offen)
  netz            nur in meinem Netz, für alle Geräte im Heim oder Büro
  lokal           nur auf diesem Rechner

E
    frage "Domain, netz oder lokal:"
    case "$(name_putzen "$ANTWORT")" in
      '') fehler "Keine Angabe, nichts eingerichtet." ;;
      netz) ART=netz ;;
      lokal | localhost) ART=lokal ;;
      *) ART=domain NAME=$ANTWORT ;;
    esac
  fi
  NAME=$(name_putzen "$NAME")
  case "$ART" in
    lokal) NAME=localhost ;;
    netz) [ -n "$NAME" ] || NAME=$(rechnername) ;;
  esac
  [ "$ART" = lokal ] || name_pruefen "$NAME"
  [ "$ART" != netz ] || netz_pruefen
}

# Antwortet auf 127.0.0.1 schon etwas? curl meldet 7, wenn niemand annimmt. Ohne --noproxy antwortete ein Proxy aus der Shell
port_belegt() {
  rc=0
  curl -s -o /dev/null --noproxy '*' --max-time 2 "http://127.0.0.1:$1" || rc=$?
  [ "$rc" != 7 ]
}

ports_pruefen() {
  if [ "$ART" = lokal ]; then
    PORT=${OPENBUCH_PORT:-3000}
    [ -n "${OPENBUCH_PORT:-}" ] || while [ "$PORT" -lt 3050 ] && port_belegt "$PORT"; do PORT=$((PORT + 1)); done
    port_belegt "$PORT" && fehler "Port $PORT ist belegt. Einen freien vorgeben: OPENBUCH_PORT=4000 vor den Aufruf setzen."
    return 0
  fi
  PORT=
  for p in 80 443; do
    port_belegt "$p" && fehler "Port $p ist auf diesem Rechner schon belegt. Läuft hier ein Webserver oder Reverse Proxy, richte OpenBuch dahinter ein: $DOKU/installation-reverse-proxy.md#eigener-reverse-proxy"
  done
  return 0
}

neueste_version() {
  ziel=$(curl -fsSL -o /dev/null -w '%{url_effective}' "$RELEASES/latest" 2> /dev/null) || ziel=
  case "$ziel" in */tag/v*) VERSION=${ziel##*/tag/v} ;; *) fehler "Unter $RELEASES gibt es keine veröffentlichte Version. Eine bestimmte: --version x.y.z" ;; esac
}

base64_32() { head -c 32 /dev/urandom | base64 | tr -d '\n'; }
hex() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

# Eine .env fehlt, aber die Datenbank eines früheren Laufs ist da: Mit neuen Schlüsseln wäre sie nicht mehr zu öffnen
alte_daten_pruefen() {
  if $DOCKER volume inspect "${PROJEKT}_db" > /dev/null 2>&1; then
    fehler "Es gibt schon eine Datenbank von OpenBuch (Volume ${PROJEKT}_db), aber in $ORDNER keine .env mit ihren Schlüsseln.
Leg die alte .env dorthin oder nenne ihren Ordner mit --ordner. Für eine zweite, getrennte Installation: OPENBUCH_PROJEKT=openbuch2 und ein eigener --ordner."
  fi
}

env_schreiben() {
  cat > .env.neu <<E
# OpenBuch, eingerichtet am $(date +%d.%m.%Y) mit deploy/einrichten.sh. Enthält alle Schlüssel: nur für dich lesbar lassen.
# Weitere Einstellungen (E-Mail, KI, Bank, Backup auf einem zweiten System) kommen als eigene Zeilen dazu:
# $DOKU/installation-konfiguration.md, danach ./openbuch.sh start

COMPOSE_PROJECT_NAME=$PROJEKT
COMPOSE_FILE=compose.yml:compose.openbuch.yml:$([ "$ART" = domain ] || printf 'compose.%s.yml:' "$ART")compose.override.yml
OPENBUCH_VERSION=$VERSION
OPENBUCH_ART=$ART
OPENBUCH_NOTFALLBLATT=

# Passkeys hängen an diesem Namen; später nicht mehr ändern
DOMAIN=$NAME
E
  [ -z "$PORT" ] || echo "OPENBUCH_PORT=$PORT" >> .env.neu
  [ -z "${OPENBUCH_REGISTRY:-}" ] || echo "OPENBUCH_REGISTRY=$OPENBUCH_REGISTRY" >> .env.neu
  cat >> .env.neu <<E

# Datenbank: Eigentümer für Migrationen und Backup, eingeschränkte Rolle haben_app für die laufende App
DB_PASSWORD=$(hex 24)
DATABASE_URL=postgres://haben_app:$(hex 24)@db:5432/haben
MIGRATION_DATABASE_URL=postgres://haben:\${DB_PASSWORD}@db:5432/haben

# Diese Schlüssel stehen auf dem Notfallblatt (./openbuch.sh notfallblatt). Nie ändern
ENCRYPTION_KEY=$(base64_32)
AUTH_SECRET=$(base64_32)
RESTIC_PASSWORD=$(base64_32)

# Code im Link zur Ersteinrichtung, gilt bis zum ersten Konto
HABEN_SETUP_CODE=$(hex 12)
E
  grep -Eqx 'RESTIC_PASSWORD=[A-Za-z0-9+/]{43}=' .env.neu && grep -Eqx 'HABEN_SETUP_CODE=[0-9a-f]{24}' .env.neu ||
    fehler "Die Schlüssel ließen sich nicht erzeugen."
  mv .env.neu .env
}

vorlage_laden() {
  curl -fsSL -o ".neu/$1" "$QUELLE/v$VERSION/deploy/$1" || fehler "$1 der Version $VERSION lässt sich nicht laden. Gibt es sie unter $RELEASES?"
}

vorlagen_laden() {
  rm -rf .neu && mkdir .neu
  vorlage_laden openbuch.sh
  for f in $(sed -n 's/^VORLAGEN="\(.*\)"$/\1/p' .neu/openbuch.sh); do vorlage_laden "$f"; done
  chmod 700 .neu/openbuch.sh
  for f in .neu/*; do mv "$f" .; done
  rm -rf .neu
}

# Zeigt die Schlüssel nur auf einem Terminal, nie in einem Protokoll
notfallblatt() {
  if [ ! -t 1 ]; then
    sag "Die Schlüssel, ohne die kein Backup lesbar ist, stehen in $ORDNER/.env. Speichere sie außerhalb dieses Rechners: $ORDNER/openbuch.sh notfallblatt"
  elif kann_fragen; then
    ./openbuch.sh notfallblatt < /dev/tty
  else
    ./openbuch.sh notfallblatt < /dev/null
  fi
}

# Nur mit den Werten aus .env, nie mit gleichnamigen aus der Shell (compose in openbuch.sh)
images_laden() {
  env -i PATH="$PATH" HOME="${HOME:-/}" ${SSH_AUTH_SOCK:+"SSH_AUTH_SOCK=$SSH_AUTH_SOCK"} \
    ${DOCKER_HOST:+"DOCKER_HOST=$DOCKER_HOST"} ${DOCKER_CONTEXT:+"DOCKER_CONTEXT=$DOCKER_CONTEXT"} \
    ${DOCKER_CONFIG:+"DOCKER_CONFIG=$DOCKER_CONFIG"} ${DOCKER_CERT_PATH:+"DOCKER_CERT_PATH=$DOCKER_CERT_PATH"} \
    ${DOCKER_TLS_VERIFY:+"DOCKER_TLS_VERIFY=$DOCKER_TLS_VERIFY"} $DOCKER compose pull < /dev/null
}

# Domain: Kommt die Seite auch von außen an? Das Zertifikat braucht beim ersten Mal bis zu einer Minute
von_aussen_pruefen() {
  [ "$ART" = domain ] || return 0
  schritt "Prüfe https://$NAME"
  i=0
  until curl -fsS -o /dev/null --max-time 5 "https://$NAME/api/health" 2> /dev/null; do
    i=$((i + 1))
    if [ "$i" -ge 20 ]; then
      sag "https://$NAME ist noch nicht erreichbar. OpenBuch selbst läuft. Prüfe, ob die Domain auf diesen Rechner zeigt und"
      sag "die Ports 80 und 443 offen sind; das Zertifikat kommt dann von selbst. Einzelheiten: docker compose logs caddy"
      return 0
    fi
    sleep 3
  done
  sag "Erreichbar, das Zertifikat ist da."
}

einrichten() {
  angaben "$@"
  command -v curl > /dev/null 2>&1 || fehler "curl fehlt."
  TEMP=$(mktemp -d)
  trap 'rm -rf "$TEMP"' EXIT
  trap 'exit 130' INT TERM HUP
  docker_pruefen

  if [ -z "$ORDNER" ]; then if [ "$(id -u)" = 0 ] && [ "$(uname -s)" = Linux ]; then ORDNER=/opt/openbuch; else ORDNER=$HOME/openbuch; fi; fi
  mkdir -p "$ORDNER/sicherung"
  cd "$ORDNER"
  ORDNER=$(pwd)

  if [ -f .env ]; then
    grep -q '^OPENBUCH_VERSION=' .env || fehler "In $ORDNER liegt eine .env, die nicht von diesem Befehl stammt. Nimm einen anderen Ordner: --ordner PFAD"
    ART=$(sed -n 's/^OPENBUCH_ART=//p' .env)
    NAME=$(sed -n 's/^DOMAIN=//p' .env)
    VERSION=$(sed -n 's/^OPENBUCH_VERSION=//p' .env)
    sag "In $ORDNER ist OpenBuch $VERSION schon eingerichtet. Schlüssel und Daten bleiben, ich starte es nur."
    sag "Eine neuere Version holst du mit: $ORDNER/openbuch.sh update"
  else
    alte_daten_pruefen
    wo_laufen
    ports_pruefen
    [ -n "$VERSION" ] || neueste_version
    schritt "Richte OpenBuch $VERSION in $ORDNER ein"
  fi
  if [ ! -x openbuch.sh ] || [ ! -f compose.yml ] || [ ! -f .env ]; then vorlagen_laden; fi
  [ -f compose.override.yml ] || cat > compose.override.yml <<'E'
# Eigene Abweichungen von compose.yml, ein Update fasst diese Datei nie an. Beispiele:
# https://github.com/codextde/openbuch/blob/main/deploy/compose.override.example.yml
services: {}
E
  [ -f .env ] || env_schreiben

  [ -n "$(sed -n 's/^OPENBUCH_NOTFALLBLATT=//p' .env)" ] || notfallblatt
  schritt "Lade die Images (beim ersten Mal etwa 1 GB)"
  images_laden || fehler "Die Images lassen sich nicht laden. Ruf den Befehl noch einmal auf; steht oben „denied“, hilft vorher: docker logout ghcr.io"
  ./openbuch.sh start < /dev/null
  von_aussen_pruefen
  if [ "$ART" = netz ] && [ "$(uname -s)" = Linux ] && [ "${NAME%.local}" != "$NAME" ] && ! command -v avahi-daemon > /dev/null 2>&1; then
    sag ""
    sag "Damit andere Geräte $NAME finden, braucht dieser Server noch: sudo apt install avahi-daemon"
  fi
  sag ""
  sag "Alles Weitere in $ORDNER: ./openbuch.sh zeigt die Befehle (status, sichern, update, zurueck)."
}

einrichten "$@"
