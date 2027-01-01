import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import { expect, it } from "vitest";

/*
 * Die Regel „Code beim Start“ (docs/entwicklung.md) ohne Build: Was eine Seite außerhalb ihrer Komponenten benutzt, lädt jeder Aufruf. Dort darf
 * keine Datei mit Komponenten hängen, auch nicht über eine .ts-Datei, die sie weiterreicht. Die Größe misst die CI (scripts/startcode/).
 */
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const NACHGELADEN = new Set(["component", "pendingComponent", "errorComponent", "notFoundComponent"]);

type Knoten = { type: string } & Record<string, unknown>;
const istKnoten = (wert: unknown): wert is Knoten => typeof wert === "object" && wert !== null && typeof (wert as Knoten).type === "string";
const text = (wert: unknown) => (wert as { name?: string; value?: string }).name ?? (wert as { value: string }).value;
const liste = (wert: unknown) => (wert ?? []) as Knoten[];

/** Alle Namen, die ein Ausdruck oder Typ benutzt; `auslassen` nennt Eigenschaften, deren Wert nicht zählt */
function namen(knoten: Knoten, auslassen = new Set<string>()): string[] {
  if (knoten.type === "Identifier") return [text(knoten)];
  return Object.entries(knoten).flatMap(([feld, wert]) => {
    if (!knoten.computed && ((feld === "key" && !knoten.shorthand) || (feld === "property" && knoten.type === "MemberExpression"))) return [];
    return (Array.isArray(wert) ? wert : [wert])
      .filter(istKnoten)
      .filter((kind) => !(kind.type === "Property" && auslassen.has(text(kind.key))))
      .flatMap((kind) => namen(kind, auslassen));
  });
}

const gelesen = new Map<string, Knoten[]>();
function anweisungen(datei: string): Knoten[] {
  const bekannt = gelesen.get(datei);
  if (bekannt) return bekannt;
  const { program, errors } = parseSync(datei, readFileSync(datei, "utf8"));
  if (errors.length > 0) throw new Error(`${datei}: ${errors[0]!.message}`);
  gelesen.set(datei, program.body as unknown as Knoten[]);
  return program.body as unknown as Knoten[];
}

/** Datei hinter einem Import oder einer Weitergabe, ohne reine Typen, Pakete und `?url` */
function ziel(datei: string, { type, source, importKind, exportKind, specifiers }: Knoten): string | null {
  const pfad = source ? text(source) : "";
  if (!/^(?:Import|Export(?:Named|All))Declaration$/.test(type) || !/^\..*\.tsx?$/.test(pfad)) return null;
  const einzeln = liste(specifiers);
  const nurTypen = einzeln.length > 0 && einzeln.every((s) => s.importKind === "type" || s.exportKind === "type");
  return importKind === "type" || exportKind === "type" || nurTypen ? null : resolve(datei, "..", pfad);
}

/** Weg zur ersten Datei mit Komponenten */
function weg(datei: string, gesehen: Set<string>): string[] | null {
  if (datei.endsWith(".tsx")) return [datei];
  if (gesehen.has(datei)) return null;
  gesehen.add(datei);
  for (const anweisung of anweisungen(datei)) {
    const naechste = ziel(datei, anweisung);
    const rest = naechste && weg(naechste, gesehen);
    if (rest) return [datei, ...rest];
  }
  return null;
}

/** Importe, die nach dem Abtrennen der Komponenten an der Seite bleiben: was ihre Angaben, Typen und Exporte benutzen */
function feste(seite: string): string[] {
  const woher = new Map<string, string>();
  const erklaert = new Map<string, Knoten>();
  const offen = new Set<string>();
  for (const anweisung of anweisungen(seite)) {
    const datei = ziel(seite, anweisung);
    if (datei) for (const s of liste(anweisung.specifiers)) if (s.importKind !== "type") woher.set(text(s.local), datei);
    const inhalt = (anweisung.declaration ?? anweisung) as Knoten;
    if (inhalt.type === "VariableDeclaration") for (const d of liste(inhalt.declarations)) for (const name of namen(d.id as Knoten)) erklaert.set(name, d);
    else if (istKnoten(inhalt.id)) erklaert.set(text(inhalt.id), inhalt);
    if (/^TS(?:TypeAlias|Interface)/.test(inhalt.type) || anweisung.type === "ExportNamedDeclaration")
      for (const name of namen(inhalt, NACHGELADEN)) offen.add(name);
  }
  for (const name of offen) for (const weiter of erklaert.has(name) ? namen(erklaert.get(name)!, NACHGELADEN) : []) offen.add(weiter);
  return [...offen].flatMap((name) => woher.get(name) ?? []);
}

const seiten = readdirSync(join(SRC, "routes"), { recursive: true, encoding: "utf8" })
  .filter((pfad) => /(?:^|\/)[^/-][^/]*\.tsx$/.test(pfad))
  .map((pfad) => join(SRC, "routes", pfad));

it("keine Seite zieht Komponenten in den Code beim Start", () => {
  expect(seiten.length).toBeGreaterThan(100);
  const verstoesse = seiten.flatMap((seite) =>
    [...new Set(feste(seite))].flatMap((datei) => {
      const gefunden = weg(datei, new Set());
      return gefunden ? [[seite, ...gefunden].map((d) => relative(SRC, d)).join(" -> ")] : [];
    }),
  );
  expect(verstoesse).toEqual([]);
});
