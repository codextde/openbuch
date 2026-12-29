#!/bin/bash
# deploy/einrichten.sh und deploy/openbuch.sh mit echten Containern: einrichten, noch einmal aufrufen, sichern, Update,
# ein Update, das nach der Migration scheitert, mit dem Weg zurück, Zurücknehmen und Umzug auf einen „neuen Rechner“.
#
#   bash deploy/tests/einrichten.sh <präfix> <tag>    etwa ghcr.io/codextde 0.20.0-amd64
#
# Images und Vorlagen kommen aus einer eigenen Registry und einem Ordner, wie sonst von ghcr.io und GitHub. Projektname,
# Volumes und Ordner sind eigene; am Ende ist alles davon wieder weg. BEHALTEN=ja lässt die Installation stehen.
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
  # Die Sicherung schreibt der Container als root
  rm -rf "$arbeit" 2> /dev/null || docker run --rm -v "$arbeit:/arbeit" --entrypoint sh "$praefix/openbuch-backup:$tag" -c 'rm -rf /arbeit/*' || true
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

export OPENBUCH_QUELLE="file://$arbeit/quelle" OPENBUCH_REGISTRY="$registry" OPENBUCH_PROJEKT="$projekt" OPENBUCH_PORT="$port"
einrichten() { sh -s -- --lokal --version 1.0.0 --ohne-fragen "$@" < "$deploy/einrichten.sh"; }

einrichten --ordner "$installation" | tee "$arbeit/erster-lauf.txt"
cd "$installation"
gesund
grep -Eq "^  http://localhost:$port/setup#code=[0-9a-f]{24}$" "$arbeit/erster-lauf.txt"
test "$(grep -Ec '^ (ENCRYPTION_KEY|AUTH_SECRET|RESTIC_PASSWORD)=.{44}$' "$arbeit/erster-lauf.txt")" = 3
test "$(sql "SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = 'haben_app'")" = f
docker compose exec -T app sh -c 'case "$DATABASE_URL" in postgres://haben_app:*) ;; *) exit 1 ;; esac' < /dev/null
pruefe "eingerichtet, gesund, mit Link, Notfallblatt und eingeschränkter Datenbankrolle"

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
pruefe "Backup im Ordner sicherung"

./openbuch.sh update 1.1.0
gesund
test "$(version)" = 1.1.0
tail -n 1 compose.yml | grep -qx '# Vorlage 1.1.0'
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
tail -n 1 compose.yml | grep -qx '# Vorlage 1.1.0'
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
printf 'ja\n' | ./openbuch.sh zurueck
gesund
test "$(version)" = 1.0.0
test "$(sql 'SELECT string_agg(n::text, $$,$$ ORDER BY n) FROM probe')" = 1,2
test "$(docker compose exec -T backup restic snapshots --tag haben-verworfen --json < /dev/null | jq length)" = 1
docker compose exec -T backup restore-check.sh < /dev/null
pruefe "Update zurückgenommen, der spätere Stand ist aussortiert, Test-Restore besteht"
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
fehlgeschlagen=nein
