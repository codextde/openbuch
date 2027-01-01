#!/usr/bin/env bash
# Liest einen fotografierten Kassenbon mit dem echten Tesseract: Die Beträge stehen in einer schmalen Spalte rechts, und ohne
# sie ist die Texterkennung für Belege wertlos. Der Bon ist erfunden.
#   bash deploy/tests/texterkennung.sh <lokales Image>    mit einem frisch aus deploy/texterkennung gebauten Image
set -euo pipefail
bild="$(cd "$(dirname "$0")" && pwd)/texterkennung-bon.jpg"
# Wie in deploy/compose.openbuch.yml: ohne Schreibrechte und ohne Netz nach außen
dienst="$(docker run -d --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges "$1")"
trap 'docker rm -f "$dienst" > /dev/null' EXIT
im_dienst() { docker exec -i "$dienst" "$@"; }
for _ in $(seq 30); do
  im_dienst bun -e "process.exit((await fetch('http://127.0.0.1:8080/gesund')).ok ? 0 : 1)" < /dev/null 2> /dev/null && break
  sleep 1
done
tabelle="$(im_dienst bun -e "
  const bild = await Bun.stdin.bytes();
  const antwort = await fetch('http://127.0.0.1:8080/seite', { method: 'POST', body: bild });
  if (!antwort.ok) throw new Error(String(antwort.status));
  console.log(await antwort.text());" < "$bild")"
for wort in LINDE 3,40 1,90 2,60 7,90 10,00 2,10 0,54 0,29 12.12.2026 004711; do
  cut -f 12 <<< "$tabelle" | grep -Fx "$wort" > /dev/null || { echo "Nicht gelesen: $wort" >&2; exit 1; }
done
# Betrag und Bezeichnung in einer Zeile (Spalten 3 bis 5 der Tabelle), damit ein Rahmen beides greift
zeile() { awk -F '\t' -v w="$1" '$12 == w { print $3 "." $4 "." $5; exit }' <<< "$tabelle"; }
test "$(zeile SUMME)" = "$(zeile 7,90)"
echo "✓ Kassenbon gelesen, mit allen Beträgen"
