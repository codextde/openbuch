/**
 * Die Seiten in docs/ nennen das Programm „Haben“, damit Änderungen aus dem Original ohne Konflikte ankommen. Beim Bauen
 * der Hilfe heißt es OpenBuch, nach denselben Regeln wie in der App (apps/web/openbuch/marke.ts). Dazu kommt, was es nur
 * in Texten gibt: Tabellen mit Soll und Haben, das Verb am Satzanfang und Namen, die das Original meinen.
 */
import { PRODUKT, textUmbenennen } from "../../apps/web/openbuch/marke.ts";

/** Hier meint „Haben“ nicht das Programm oder ist ein Name, den man genau so suchen muss */
const BLEIBT: readonly RegExp[] = [
  // Kontoseite: | Soll | Haben |, **Soll** und **Haben**, `H`, `Haben`
  /\bSoll(?:\*\*|`)?(?:[,/|–-]|\s|und|oder|an){1,8}(?:\*\*|`)?Haben\b(?=[\s,.;:/|*`)–-])(?! (?:bucht|liest|nimmt|rechnet|legt|schlägt|zeigt)\b)/g,
  /`H`, `Haben`/g,
  /(?:unter|„Soll“ und) „Haben“/g,
  /\bSoll (?:=|muss gleich) Haben\b/g,
  /\bH für Haben\b/g,
  /\bHaben kumuliert\b/g,
  /\bHaben-(?:Konto|Saldo)\b/g,
  // Verb
  /(?<=(?:^|\n)\s*(?:[-*] |\d+\. )?|[.:;!?)*] )Haben(?= (?:sie (?:sich|dieselbe|verschiedene)|sich|alle|beide|zwei|mehrere) )/g,
  // Das Original, seine Angebote und die Erweiterung, wie sie in den Stores heißt
  /\bHaben(?= (?:Cloud|AT|by Tristan Teufel|für Mein ELSTER)\b)/g,
  /\[Haben\](?=\(https:\/\/github\.com\/Speicherstadt\/haben\))/g,
  /„Roadmap Haben“/g,
  /\b(?:Nummer|Fassung) von Haben\b/g,
  /\bUnterschiede (?:zu|zwischen OpenBuch und) Haben\b/g,
  // Dateinamen der Jahresarchive, sie bleiben mit Haben lesbar
  /\bHaben-(?=<Jahr>|\*\.zip|\d{4}\b)/g,
];

/** Platzhalter ohne Buchstaben; steht in keiner Seite */
const MARKE = "\u{E000}";

export function hilfeUmbenennen(text: string): string {
  const geschuetzt: string[] = [];
  const maskiert = BLEIBT.reduce(
    (stand, muster) =>
      stand.replace(muster, (treffer) => {
        geschuetzt.push(treffer);
        return `${MARKE}${geschuetzt.length - 1}${MARKE}`;
      }),
    text,
  );
  // „zum Haben-Client“ ist keine Kontoseite: Mit Bindestrich bleibt nur, was oben steht
  return textUmbenennen(maskiert.replace(/\bHaben-/g, `${PRODUKT}-`), "docs").replace(
    new RegExp(`${MARKE}(\\d+)${MARKE}`, "g"),
    (_, nummer: string) => geschuetzt[Number(nummer)]!,
  );
}
