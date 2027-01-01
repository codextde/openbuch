#!/usr/bin/env bash
# Liest mit dem echten Tesseract einen fotografierten Kassenbon, dessen Beträge in einer schmalen Spalte rechts stehen, und eine
# Rechnung, die richtig herum, auf der Seite und auf dem Kopf liegt. Beide sind erfunden.
#   bash deploy/tests/texterkennung.sh <lokales Image>    mit einem frisch aus deploy/texterkennung gebauten Image
set -euo pipefail
ordner="$(cd "$(dirname "$0")" && pwd)"
# Wie in deploy/compose.openbuch.yml: ohne Schreibrechte und ohne Netz nach außen
dienst="$(docker run -d --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges "$1")"
trap 'docker rm -f "$dienst" > /dev/null' EXIT
im_dienst() { docker exec -i "$dienst" "$@"; }
for _ in $(seq 30); do
  im_dienst bun -e "process.exit((await fetch('http://127.0.0.1:8080/gesund')).ok ? 0 : 1)" < /dev/null 2> /dev/null && break
  sleep 1
done
# lesen <Bild> <Grad im Uhrzeigersinn>
lesen() {
  im_dienst bun -e "
    const bild = await Bun.stdin.bytes();
    const body = $2 ? await new Bun.Image(bild).rotate($2).png().bytes() : bild;
    const antwort = await fetch('http://127.0.0.1:8080/seite', { method: 'POST', body });
    if (!antwort.ok) throw new Error(String(antwort.status));
    console.log(await antwort.text());" < "$ordner/$1"
}
enthaelt() {
  local wort
  for wort in "$@"; do
    # „480,00€“ ohne Abstand ist auch richtig gelesen
    cut -f 12 <<< "$tabelle" | sed 's/€$//' | grep -Fx "$wort" > /dev/null || { echo "Nicht gelesen: $wort" >&2; return 1; }
  done
}
tabelle="$(lesen texterkennung-bon.jpg 0)"
enthaelt LINDE 3,40 1,90 2,60 7,90 10,00 2,10 0,54 0,29 12.12.2026 004711
# Betrag und Bezeichnung in einer Zeile (Spalten 3 bis 5 der Tabelle), damit ein Rahmen beides greift
zeile() { awk -F '\t' -v w="$1" '$12 == w { print $3 "." $4 "." $5; exit }' <<< "$tabelle"; }
test "$(zeile SUMME)" = "$(zeile 7,90)"
echo "✓ Kassenbon gelesen, mit allen Beträgen"
for grad in 0 90 180 270; do
  tabelle="$(lesen texterkennung-seite.png "$grad")"
  enthaelt Hafenkontor RE-2026-0815 12.12.2026 480,00 135,50 615,50 116,95 732,45 || { echo "Rechnung um $grad Grad gedreht" >&2; exit 1; }
  # Die Seite hat 69 Wörter; erfundene kämen dazu
  test "$(grep -c '^5' <<< "$tabelle")" -lt 80 || { echo "Erfundene Wörter bei $grad Grad" >&2; exit 1; }
done
echo "✓ Rechnung in allen vier Richtungen gelesen"
