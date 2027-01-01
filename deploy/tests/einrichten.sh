#!/usr/bin/env bash
# deploy/einrichten.sh und deploy/openbuch.sh mit echten Containern: einrichten, noch einmal aufrufen, sichern, Update,
# ein Update, das nach der Migration scheitert, mit dem Weg zurück, Zurücknehmen und Umzug auf einen „neuen Rechner“.
# Läuft als normaler Benutzer, der docker aufrufen darf: Als root fiele nicht auf, wenn er den Ordner sicherung nicht lesen
# kann.
#
#   bash deploy/tests/einrichten.sh <präfix> <tag>    etwa ghcr.io/codextde 0.20.0-amd64
#
# Images und Vorlagen kommen aus einer eigenen Registry und einem Ordner, wie sonst von ghcr.io und GitHub. Projektname,
# Volumes und Ordner sind eigene; am Ende ist alles davon wieder weg, bis auf ein leeres Volume ohne Namen, das das
# PostgreSQL-Image anlegt. BEHALTEN=ja lässt die Installation stehen.
set -euo pipefail
praefix="$1" tag="$2"
deploy="$(cd "$(dirname "$0")/.." && pwd)"
registry_port="${REGISTRY_PORT:-5055}" port="${PORT:-3190}"
projekt="${PROJEKT:-openbuch-probe}"
arbeit="$(mktemp -d "${ARBEIT:-${TMPDIR:-/tmp}}/openbuch-probe.XXXXXX")"
registry="localhost:$registry_port/probe"
installation="$arbeit/openbuch" zweite="$arbeit/neuer-rechner"
fehlgeschlagen=ja

aufraeumen() {
  for ordner in "$installation" "$zweite"; do
    [ -f "$ordner/.env" ] || continue
    if [ "$fehlgeschlagen" = ja ]; then (cd "$ordner" && docker compose logs --tail 60 app db) || true; fi
    [ "${BEHALTEN:-}" = ja ] || (cd "$ordner" && docker compose --profile '*' down -v --remove-orphans) > /dev/null 2>&1 || true
  done
  if [ "${BEHALTEN:-}" = ja ]; then
    echo "Steht noch: $installation"
    return
  fi
  docker rm -fv "$projekt-registry" > /dev/null 2>&1 || true
  docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$registry/" | xargs docker image rm > /dev/null 2>&1 || true
  rm -rf "$arbeit"
}
trap aufraeumen EXIT

pruefe() { echo "✓ $*"; }
sql() { docker compose exec -T db psql -X -At -U haben -d haben -c "$1" < /dev/null; }
gesund() { curl -fsS -o /dev/null "http://localhost:$port/api/health"; }
version() { sed -n 's/^OPENBUCH_VERSION=//p' .env; }

docker run -d --name "$projekt-registry" -p "127.0.0.1:$registry_port:5000" registry:2 > /dev/null
until curl -fs -o /dev/null "http://localhost:$registry_port/v2/"; do sleep 1; done
mkdir "$arbeit/bild"
# Eine Version, die migriert, dabei Daten ändert und dann nicht startet
cat > "$arbeit/bild/kaputt.sh" <<'S'
#!/bin/sh
set -eu
cd /app/apps/web
bun src/server/db/migrate.ts
bun -e 'const s = new Bun.SQL(process.env.MIGRATION_DATABASE_URL); await s`create table kaputt (x int)`; await s`delete from probe`; await s.end()'
echo "Absichtlicher Fehler nach der Migration" >&2
exit 1
S
chmod 755 "$arbeit/bild/kaputt.sh"
printf 'ARG BASIS\nFROM $BASIS\nCOPY kaputt.sh /usr/local/bin/haben-entrypoint\n' > "$arbeit/bild/Containerfile"
docker build -q --build-arg "BASIS=$praefix/openbuch:$tag" -t "$registry/openbuch:1.2.0" -f "$arbeit/bild/Containerfile" "$arbeit/bild" > /dev/null
for v in 1.0.0 1.1.0 1.2.0; do
  mkdir -p "$arbeit/quelle/v$v/deploy"
  cp "$deploy"/compose.yml "$deploy"/compose.openbuch.yml "$deploy"/compose.lokal.yml "$deploy"/compose.netz.yml "$deploy"/openbuch.sh "$arbeit/quelle/v$v/deploy/"
  echo "# Vorlage $v" >> "$arbeit/quelle/v$v/deploy/compose.yml"
  for i in openbuch openbuch-db openbuch-backup; do
    [ "$i $v" = "openbuch 1.2.0" ] || docker tag "$praefix/$i:$tag" "$registry/$i:$v"
    docker push -q "$registry/$i:$v" > /dev/null
  done
done
docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$registry/" | xargs docker image rm > /dev/null

# grep ohne -q hinter openbuch.sh: -q hört beim ersten Treffer auf, und das Skript bräche an der geschlossenen Pipe ab

# Was jemand in seiner Shell stehen hat, gilt nie für die Installation: Docker Compose zöge es der .env vor
export ANTHROPIC_API_KEY=aus-der-shell AWS_ACCESS_KEY_ID=aus-der-shell RESTIC_PASSWORD=aus-der-shell ENCRYPTION_KEY=aus-der-shell
export OPENBUCH_VERSION=0.0.1 COMPOSE_PROFILES=restore
compose_env() { sed -n "s/^$1=//p" .env; }

export OPENBUCH_QUELLE="file://$arbeit/quelle" OPENBUCH_REGISTRY="$registry" OPENBUCH_PROJEKT="$projekt" OPENBUCH_PORT="$port"
einrichten() { sh -s -- --lokal --version 1.0.0 --ohne-fragen "$@" < "$deploy/einrichten.sh"; }

einrichten --ordner "$installation" | tee "$arbeit/erster-lauf.txt"
cd "$installation"
gesund
# Die Ausgabe hier ist kein Terminal: keine Schlüssel und kein Einrichtungscode, nur wie man sie bekommt
for s in ENCRYPTION_KEY AUTH_SECRET RESTIC_PASSWORD HABEN_SETUP_CODE; do
  wert="$(compose_env "$s")"
  test -n "$wert"
  if grep -qF "$wert" "$arbeit/erster-lauf.txt"; then exit 1; fi
done
grep -q "openbuch.sh link" "$arbeit/erster-lauf.txt"
./openbuch.sh link | grep -E "^  http://localhost:$port/setup#code=[0-9a-f]{24}$" > /dev/null
test "$(./openbuch.sh notfallblatt | grep -Ec '^ (ENCRYPTION_KEY|AUTH_SECRET|RESTIC_PASSWORD)=.{44}$')" = 3
test "$(sql "SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = 'haben_app'")" = f
docker compose exec -T app sh -c 'case "$DATABASE_URL" in postgres://haben_app:*) ;; *) exit 1 ;; esac' < /dev/null
pruefe "eingerichtet, gesund, mit Link, Notfallblatt und eingeschränkter Datenbankrolle"

test -z "$(docker compose exec -T app printenv ANTHROPIC_API_KEY < /dev/null)"
test -z "$(docker compose exec -T backup printenv AWS_ACCESS_KEY_ID < /dev/null)"
test "$(docker compose exec -T backup printenv RESTIC_PASSWORD < /dev/null)" = "$(compose_env RESTIC_PASSWORD)"
test "$(docker compose exec -T app printenv HABEN_ENCRYPTION_KEY < /dev/null)" = "$(compose_env ENCRYPTION_KEY)"
pruefe "nichts aus der Shell kommt in die Container"

cp .env "$arbeit/env-vorher"
einrichten --ordner "$installation" > /dev/null
cmp .env "$arbeit/env-vorher"
gesund
pruefe "zweiter Aufruf ändert keine Schlüssel"

if OPENBUCH_PORT='' einrichten --ordner "$arbeit/ohne-env" > "$arbeit/ohne-env.txt" 2>&1; then exit 1; fi
grep -q "Es gibt schon eine Datenbank" "$arbeit/ohne-env.txt"
pruefe "vorhandene Datenbank ohne ihre .env: keine neuen Schlüssel"

sql "CREATE TABLE probe (n int); INSERT INTO probe VALUES (1); GRANT SELECT ON probe TO haben_app" > /dev/null
docker compose exec -T app sh -c 'echo Beleg > /var/lib/haben/belege/probe.txt' < /dev/null
./openbuch.sh sichern
test -s sicherung/config
test -z "$(find sicherung ! -user "$(id -un)")"
pruefe "Backup im Ordner sicherung, lesbar für den Besitzer"

./openbuch.sh update 1.1.0
gesund
test "$(version)" = 1.1.0
test "$(tail -n 1 compose.yml)" = '# Vorlage 1.1.0'
test "$(docker inspect -f '{{.Config.Image}}' "$(docker compose ps -q app)")" = "$registry/openbuch:1.1.0"
test "$(sql 'SELECT n FROM probe')" = 1
pruefe "Update auf 1.1.0"

if ./openbuch.sh update 1.0.0 > "$arbeit/aelter.txt" 2>&1; then exit 1; fi
grep -q "ist älter als" "$arbeit/aelter.txt"
if ./openbuch.sh update 1.9.0 > "$arbeit/fehlt.txt" 2>&1; then exit 1; fi
gesund
pruefe "ältere und fehlende Version abgelehnt, alles läuft weiter"

sql "INSERT INTO probe VALUES (2)" > /dev/null
if ./openbuch.sh update 1.2.0 > "$arbeit/kaputt.txt" 2>&1; then exit 1; fi
cat "$arbeit/kaputt.txt"
grep -q "OpenBuch 1.1.0 läuft wieder, mit allen Daten" "$arbeit/kaputt.txt"
gesund
test "$(version)" = 1.1.0
test "$(tail -n 1 compose.yml)" = '# Vorlage 1.1.0'
test "$(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = 1,2
test "$(sql "SELECT to_regclass('kaputt') IS NULL")" = t
test "$(docker compose exec -T app cat /var/lib/haben/belege/probe.txt < /dev/null)" = Beleg
grep -q "Absichtlicher Fehler" update-fehler.log
test ! -e .vorher && test ! -e .neu && test ! -e .sperre
pruefe "gescheitertes Update: von selbst zurück auf 1.1.0 mit allen Daten"

# Von Hand zurück: 1.1.0 noch einmal als Update von 1.0.0
sed -i.alt 's/^OPENBUCH_VERSION=.*/OPENBUCH_VERSION=1.0.0/' .env && rm .env.alt
./openbuch.sh start > /dev/null
./openbuch.sh update 1.1.0 > /dev/null
sql "INSERT INTO probe VALUES (3)" > /dev/null
./openbuch.sh sichern > /dev/null
if printf 'nein\n' | ./openbuch.sh zurueck > /dev/null 2>&1; then exit 1; fi
gesund
# Der Bestand eines neueren PostgreSQL, wie ihn ein Update hinterlässt
neueres=/var/lib/postgresql/data/99
docker compose exec -T db sh -c "mkdir -p $neueres/docker && echo 99 > $neueres/docker/PG_VERSION" < /dev/null
# Das Einspielen scheitert: Die alte Version darf mit den neuen Daten nicht starten, auch nicht auf Zuruf
cp .vorher/stand "$arbeit/stand"
echo 00000000 > .vorher/stand
if printf 'ja\n' | ./openbuch.sh zurueck > "$arbeit/rueckweg.txt" 2>&1; then exit 1; fi
for befehl in start sichern "update 1.2.0"; do
  # shellcheck disable=SC2086 # Befehl und Version
  if ./openbuch.sh $befehl > "$arbeit/$befehl.txt" 2>&1; then exit 1; fi
done
if einrichten --ordner "$installation" > /dev/null 2>&1; then exit 1; fi
if gesund 2> /dev/null; then exit 1; fi
./openbuch.sh status | grep "Der Weg zurück ist nicht fertig, weiter mit ./openbuch.sh zurueck" > /dev/null
cp "$arbeit/stand" .vorher/stand
pruefe "Weg zurück gescheitert: OpenBuch bleibt aus, bis er zu Ende ist"

./openbuch.sh start | tee "$arbeit/zurueck.txt"
gesund
test ! -e .vorher
docker compose exec -T db test ! -e "$neueres" < /dev/null
test "$(version)" = 1.0.0
test "$(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = 1,2
test "$(docker compose exec -T backup restic snapshots --tag haben-verworfen --json < /dev/null | jq length)" = 1
spaeter="$(sed -n 's/.*update 1.1.0 && .*wiederherstellen \([0-9a-f]*\)$/\1/p' "$arbeit/zurueck.txt")"
docker compose exec -T backup restic cat snapshot "$spaeter" < /dev/null > /dev/null
docker compose exec -T backup restore-check.sh < /dev/null
test -z "$(find sicherung ! -user "$(id -un)")"
pruefe "Update zurückgenommen, der spätere Stand ist aussortiert und auffindbar, Test-Restore besteht"

./openbuch.sh update 1.1.0 > /dev/null
printf 'ja\n' | ./openbuch.sh wiederherstellen "$spaeter" > /dev/null
test "$(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = 1,2,3
printf 'ja\n' | ./openbuch.sh zurueck > /dev/null
test "$(version) $(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = "1.0.0 1,2"
pruefe "mit den angezeigten Befehlen wieder zum späteren Stand und noch einmal zurück"

# Belegdateien verschlüsseln: Der Schlüssel kommt auf das Notfallblatt, und start erinnert daran
sed -i.alt "s/^OPENBUCH_NOTFALLBLATT=.*/OPENBUCH_NOTFALLBLATT=2026-01-01_1/" .env && rm .env.alt
echo "STORAGE_ENCRYPTION_KEY=$(head -c 32 /dev/urandom | base64)" >> .env
./openbuch.sh start | grep "openbuch.sh notfallblatt" > /dev/null
./openbuch.sh notfallblatt | grep -xF " STORAGE_ENCRYPTION_KEY=$(compose_env STORAGE_ENCRYPTION_KEY)" > /dev/null
sed -i.alt "/^STORAGE_ENCRYPTION_KEY=/d" .env && rm .env.alt
./openbuch.sh start > /dev/null
pruefe "neuer Schlüssel für Belegdateien steht auf dem Notfallblatt"
./openbuch.sh status
docker compose down > /dev/null 2>&1

# Notfallblatt: neuer Rechner, nur die drei Schlüssel und der Ordner sicherung
export OPENBUCH_PROJEKT="$projekt-neu"
einrichten --ordner "$zweite" > /dev/null
for s in ENCRYPTION_KEY AUTH_SECRET RESTIC_PASSWORD; do
  wert="$(sed -n "s/^$s=//p" .env)"
  sed -i.alt "s|^$s=.*|$s=$wert|" "$zweite/.env"
done
cd "$zweite"
rm -rf sicherung
cp -R "$installation/sicherung" sicherung
printf 'ja\n' | ./openbuch.sh wiederherstellen
gesund
test "$(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = 1,2
test "$(docker compose exec -T app cat /var/lib/haben/belege/probe.txt < /dev/null)" = Beleg
pruefe "neuer Rechner mit Notfallblatt und Ordner sicherung"

# Zweite Firma, angelegt wie nach „Firma anlegen“: Ab dem nächsten Start gehört jeder Zugriff auf die Datenbank zu einer
# Firma. Fragt ein Modul sie schon beim Laden, antworten alle Seiten mit 500
sql "INSERT INTO openbuch_firmen (nr, kennung, name) VALUES (2, 'zweite', 'Zweite Firma')" > /dev/null
docker compose restart app > /dev/null 2>&1
OPENBUCH_WARTEN=180 ./openbuch.sh start > /dev/null
gesund
test "$(curl -sL -o /dev/null -w '%{http_code}' "http://localhost:$port/")" = 200
test "$(sql "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database WHERE datname LIKE 'haben%'")" = haben,haben_firma_2,haben_zentrale
./openbuch.sh sichern > /dev/null
docker compose exec -T backup restore-check.sh < /dev/null
pruefe "zweite Firma: startet, antwortet und steht im Backup"
fehlgeschlagen=nein
