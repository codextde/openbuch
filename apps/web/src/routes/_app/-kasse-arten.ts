/* Arten, die OpenBuch im Formular „Eintragen“ der Kasse dazutut */

export const EIGENE_ARTEN = {
  ausgabe: "Ausgabe ohne Beleg",
  belegbar: "Beleg bar bezahlt",
  erstattung: "Erstattung an einen Kunden",
  trinkgeld: "Trinkgeld auszahlen",
} as const;

export type EigeneArt = keyof typeof EIGENE_ARTEN;

export const istEigeneArt = (art: string): art is EigeneArt => Object.hasOwn(EIGENE_ARTEN, art);

export const eigeneArtHinweis: Record<EigeneArt, string> = {
  ausgabe:
    "OpenBuch schreibt einen Eigenbeleg und bucht ihn als Ausgabe aus der Kasse. Vorsteuer gibt es daraus nicht: Hast du eine Rechnung oder einen Kassenbon, lade ihn unter Belege hoch und wähle „Bar aus der Kasse“.",
  belegbar: "Für einen gebuchten Beleg auf Rechnung, den du jetzt bar bezahlst, ganz oder zum Teil. Gebucht wird Verbindlichkeiten an Kasse.",
  erstattung: "Geld zurück zu einer Stornorechnung oder Korrektur, gebucht wie die Erstattung über die Bank, nur aus der Kasse.",
  trinkgeld: "Für Trinkgeld auf Karte, das am Tag der Zahlung in der Kasse geblieben ist und jetzt bar an die Angestellten geht.",
};
