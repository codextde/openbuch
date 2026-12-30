/*
 * Aus dem Text einer E-Mail wieder eine Vorlage: Zeilen, die noch so dastehen wie eingesetzt, bekommen die Zeile der Vorlage
 * zurück; in geänderten Zeilen werden die Werte des Belegs zu ihren Platzhaltern.
 */

interface Texte {
  subject: string;
  body: string;
}

/** Kürzere Werte (Anzahl „2“) stehen zu oft zufällig im Text */
const MINDESTENS = 3;
/** „Rechnung“ ist auch ein gewöhnliches Wort; in geänderten Zeilen bleibt es stehen */
const NUR_UNVERAENDERT = new Set(["art"]);

const buchstabeOderZiffer = (zeichen: string | undefined) => zeichen !== undefined && /[\p{L}\p{N}]/u.test(zeichen);

function werteErsetzen(zeile: string, wert: string, name: string): string {
  // Schon eingesetzte Platzhalter bleiben unberührt
  return zeile
    .split(/(\{\w+\})/)
    .map((stueck, i) => (i % 2 === 1 ? stueck : ganzeWoerter(stueck, wert, `{${name}}`)))
    .join("");
}

function ganzeWoerter(text: string, wert: string, ersatz: string): string {
  const stellen = text.split(wert);
  return stellen.slice(1).reduce((bisher, danach) => {
    const mitten = (buchstabeOderZiffer(wert[0]) && buchstabeOderZiffer(bisher.at(-1))) || (buchstabeOderZiffer(wert.at(-1)) && buchstabeOderZiffer(danach[0]));
    return bisher + (mitten ? wert : ersatz) + danach;
  }, stellen[0]!);
}

/** `eingesetzt` ist die Vorlage mit den Werten, wie das Formular sie zeigte; bei gleichen Werten gewinnt der Platzhalter, den sie nennt */
export function textZuVorlage(text: Texte, vorlage: Texte, eingesetzt: Texte, werte: Record<string, string>): Texte {
  const genannt = `${vorlage.subject}\n${vorlage.body}`;
  const paare = Object.entries(werte)
    .filter(([name, wert]) => wert.trim().length >= MINDESTENS && !NUR_UNVERAENDERT.has(name))
    .sort(([a, x], [b, y]) => y.length - x.length || Number(genannt.includes(`{${b}}`)) - Number(genannt.includes(`{${a}}`)));
  const zurueck = (feld: keyof Texte) => {
    const vorher = eingesetzt[feld].split("\n");
    const roh = vorlage[feld].split("\n");
    // Nur wenn jede Zeile der Vorlage eine Zeile im Text ist, passen die Nummern zueinander
    const bekannt = new Map(vorher.length === roh.length ? vorher.map((zeile, i) => [zeile, roh[i]!] as const) : []);
    return text[feld]
      .split("\n")
      .map((zeile) => bekannt.get(zeile) ?? paare.reduce((z, [name, wert]) => werteErsetzen(z, wert, name), zeile))
      .join("\n");
  };
  return { subject: zurueck("subject"), body: zurueck("body") };
}
