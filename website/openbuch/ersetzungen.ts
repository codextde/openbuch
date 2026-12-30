/**
 * Stellen in Seiten aus Haben, die für OpenBuch anders lauten müssen: Datei ab docs/ → [vorher, nachher]. Die Seite selbst
 * bleibt unverändert. Fehlt eine Stelle nach einer Übernahme aus Haben, bricht der Build ab und nennt sie.
 */
export const ERSETZUNGEN: Readonly<Record<string, readonly (readonly [vorher: string, nachher: string])[]>> = {
  "schnellstart.md": [
    ["In den übrigen Seiten der Doku heißt das Programm oft „Haben“. So heißt das Original, auf dem OpenBuch aufbaut; die Anleitungen gelten genauso.\n\n", ""],
  ],
  // Ohne onsubmit: Die Hilfe erlaubt keine Skripte in Attributen. method="dialog" außerhalb eines Dialogs sendet nichts ab
  "compose-generator.md": [['<form class="cg-panel" onsubmit="return false;">', '<form class="cg-panel" method="dialog">']],
};
