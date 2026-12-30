# Fahrtenbuch der Digitalen LohnSchnittstelle

Das Bundeszentralamt für Steuern veröffentlicht die Digitale LohnSchnittstelle je Jahr neu, zuletzt 2027.1. Einen Befund gibt es dafür nicht: im Dezember von selbst prüfen.

1. Dort den Teil „Fahrtenbuch“ mit Datensatzbeschreibung und Fragen und Antworten laden.
2. Dateien, Felder, Typen und Reihenfolge mit `packages/core/src/openbuch/dls-fahrtenbuch.ts` vergleichen, auch die Schreibweise der Feldnamen.
3. `DLS_FAHRTENBUCH_VERSION` anheben. Haben sich Felder geändert, gelten sie erst für Jahre ab der neuen Fassung; ältere Jahre behalten ihre.
