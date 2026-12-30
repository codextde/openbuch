/**
 * Stellen in Seiten aus Haben, die für OpenBuch anders lauten müssen: Datei ab docs/ → [vorher, nachher]. Die Seite selbst
 * bleibt unverändert. Fehlt eine Stelle nach einer Übernahme aus Haben, bricht der Build ab und nennt sie.
 */
export const ERSETZUNGEN: Readonly<Record<string, readonly (readonly [vorher: string, nachher: string])[]>> = {
  "schnellstart.md": [
    ["In den übrigen Seiten der Doku heißt das Programm oft „Haben“. So heißt das Original, auf dem OpenBuch aufbaut; die Anleitungen gelten genauso.\n\n", ""],
  ],
  "ueberblick.md": [
    ['title: "Alle Funktionen der Open-Source-Buchhaltung im Überblick"', 'title: "Alle Themen der Hilfe"'],
    ["# Dokumentation\n", "# Alle Themen\n"],
    [
      "Den Rundgang in Bildern gibt die [Startseite](index.md). Hier der Einstieg je Bereich; alle Seiten stehen in der Navigation.",
      "Der Einstieg je Bereich. Alle Seiten stehen im Menü, was OpenBuch kann, unter [Funktionen](funktionen.md).",
    ],
  ],
  // Die Aufnahme von OpenBuch zeigt den oberen Teil ohne eingerichtetes ERiC
  "umsatzsteuer.md": [["links und dem Bereich An ELSTER übermitteln mit Zertifikat, PIN und Testoption rechts", "links und den Wegen zur Abgabe rechts"]],
  // OpenBuch hat keine eigenen Kanäle neben den Issues; Discord und Discussions gehören zum Original
  "installation-probleme.md": [
    [
      "Frag im Forum `#hilfe` auf [Discord](https://discord.gg/CT2GQytSYH) oder unter [Q&A in den Discussions](https://github.com/codextde/openbuch/issues), wenn die Antwort für andere auffindbar bleiben soll; ist es ein Fehler in Haben, wird daraus ein Issue.",
      "Schreib ein [Issue](https://github.com/codextde/openbuch/issues): deine Version, wie du installiert hast und die Meldung aus dem Log, ohne echte Belege, Namen und Zugangsdaten.",
    ],
  ],
  "installation-ki.md": [["mit `https://haben.app` als Adresse", "mit `https://github.com/codextde/openbuch` als Adresse"]],
  // Farbe ab Werk und Zeichen der App (apps/web/openbuch/marke.ts)
  "installation-marke.md": [["anfangs ist es Wald", "anfangs ist es Ozean"]],
  "elster-mit-erweiterung.md": [["; sie hat dasselbe Symbol wie Haben, ein dunkles „H“ auf Grün.", "; ihr Symbol ist ein dunkles „H“ auf Grün."]],
  // Ohne onsubmit: Die Hilfe erlaubt keine Skripte in Attributen. method="dialog" außerhalb eines Dialogs sendet nichts ab
  "compose-generator.md": [
    ['<form class="cg-panel" onsubmit="return false;">', '<form class="cg-panel" method="dialog">'],
    ["<h3>Nächste Schritte</h3>", "<h2>Nächste Schritte</h2>"],
  ],
};
