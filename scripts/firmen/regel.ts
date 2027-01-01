import { parseSync } from "oxc-parser";

/*
 * Kein Zugriff auf `db` oder `env()` beim Laden eines Servermoduls. Mit mehreren Firmen gehört beides zu der Firma der
 * Anfrage (apps/web/src/server/firmen/kontext.ts), beim Laden gilt noch keine: Der Zugriff wirft, und jede Seite, deren
 * Code das Modul braucht, antwortet nach dem nächsten Start mit 500. Mit nur einer Firma fällt das nicht auf.
 */

export interface Verstoss {
  start: number;
  was: string;
}

interface Knoten {
  type: string;
  start: number;
  [feld: string]: unknown;
}

/** Was darin steht, läuft erst beim Aufruf */
const SPAETER = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ImportDeclaration"]);
/** Von TypeScript nur, was einen Ausdruck umschließt; alles andere sind Typen */
const AUSDRUCK = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"]);

const istKnoten = (wert: unknown): wert is Knoten => typeof (wert as Knoten | null)?.type === "string";
const name = (wert: unknown): unknown => (istKnoten(wert) && wert.type === "Identifier" ? wert.name : undefined);

export function beimLaden(datei: string, code: string): Verstoss[] {
  const gefunden: Verstoss[] = [];
  const besuchen = (knoten: Knoten): void => {
    if (SPAETER.has(knoten.type) || (knoten.type.startsWith("TS") && !AUSDRUCK.has(knoten.type))) return;
    // Felder einer Klasse laufen mit `new`, nur statische beim Laden
    if (knoten.type === "PropertyDefinition" && !knoten.static) return;
    if (knoten.type === "MemberExpression" && name(knoten.object) === "db") gefunden.push({ start: knoten.start, was: "db" });
    if (knoten.type === "CallExpression" && name(knoten.callee) === "env") gefunden.push({ start: knoten.start, was: "env()" });
    for (const wert of Object.values(knoten)) for (const kind of Array.isArray(wert) ? wert : [wert]) if (istKnoten(kind)) besuchen(kind);
  };
  besuchen(parseSync(datei, code).program as unknown as Knoten);
  return gefunden;
}
