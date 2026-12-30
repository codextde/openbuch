/** Prüft Links auf die Hilfe gegen docs/, ohne sie zu bauen; für hilfe.test.ts */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { sprungziele } from "../../../website/openbuch/anker.ts";
import type { Nav } from "../../../website/openbuch/nav.ts";

export const WURZEL = join(import.meta.dirname, "../../..");
export const DOCS = join(WURZEL, "docs");

export const dateienIn = (ordner: string, muster: RegExp): string[] =>
  readdirSync(ordner, { recursive: true, encoding: "utf8" })
    .filter((datei) => muster.test(datei) && !datei.includes("node_modules"))
    .map((datei) => join(ordner, datei));

/** Eine Konstante der Website, ohne sie zu importieren: Deren Pakete sind hier nicht installiert */
function ausWebsite<T>(datei: string, name: string): T {
  const quelle = readFileSync(join(WURZEL, "website/src", datei), "utf8");
  const wert = new RegExp(`export const ${name}: \\w+ = ([[{][\\s\\S]*?\\n[\\]}]);`).exec(quelle)?.[1];
  if (!wert) throw new Error(`website/src/${datei}: export const ${name} nicht gefunden`);
  return new Function(`return ${wert}`)() as T;
}

export const originalNav = () => ausWebsite<Nav>("nav.ts", "nav");
const movedAnchors = ausWebsite<Record<string, Record<string, string>>>("moved-anchors.ts", "movedAnchors");

const ziele = new Map<string, Set<string>>();

/** Was an `seite` (ohne .md) auf den Anker `#…` antwortet, umgezogene Abschnitte eingeschlossen; undefined ohne die Seite */
function ankerVon(seite: string): Set<string> | undefined {
  const bekannt = ziele.get(seite);
  if (bekannt) return bekannt;
  const datei = join(DOCS, `${seite}.md`);
  if (!existsSync(datei)) return undefined;
  const text = readFileSync(datei, "utf8");
  const gefunden = new Set([...sprungziele(text), ...Object.keys(movedAnchors[seite] ?? {})]);
  ziele.set(seite, gefunden);
  return gefunden;
}

/** Warum ein Link ins Leere führt; `ziel` wie „bank-skonto#kursdifferenz“, ohne Endung */
export function linkProblem(ziel: string): string | undefined {
  const [seite = "", anker] = ziel.split("#");
  const vorhanden = ankerVon(seite || "index");
  if (!vorhanden) return `docs/${seite}.md gibt es nicht`;
  return anker === undefined || vorhanden.has(decodeURIComponent(anker)) ? undefined : `docs/${seite}.md hat keinen Abschnitt #${decodeURIComponent(anker)}`;
}

/** Links einer Seite auf andere Seiten und eigene Abschnitte, ohne die in Codeblöcken */
export function linksIn(datei: string): string[] {
  const seite = posix.relative(DOCS, datei).replace(/\.md$/, "");
  const text = readFileSync(datei, "utf8")
    .replace(/^ *(`{3,}|~{3,})[\s\S]*?^ *\1 *$/gm, "")
    .replace(/`[^`\n]*`/g, "");
  return [...text.matchAll(/(?:\]\(|href=")(?!https?:|mailto:|\/)([^)\s"#]*\.md)?(#[^)\s"]+)?(?=[)\s"])/g)]
    .filter(([, pfad, anker]) => pfad ?? anker)
    .map(([, pfad, anker = ""]) => `${pfad ? posix.join(posix.dirname(seite), pfad).replace(/\.md$/, "") : seite}${anker}`);
}
