import { fileURLToPath } from "node:url";
import { parseSync, type Plugin } from "vite";

/*
 * Mit mehreren Firmen gehört zu jeder Adresse unter /api der Anfang der Firma (src/openbuch/firmen/pfad.ts). Die Seiten von
 * Haben schreiben sie fest in den Quelltext, an weit über hundert Stellen und mit jedem Update an weiteren. Deshalb setzt der Build den
 * Aufruf darum: `"/api/beleg/" + id` wird `mitFirmenpfad("/api/beleg/" + id)`. Mit nur einer Firma ist der Anfang leer.
 */

const HELFER = fileURLToPath(new URL("../src/openbuch/firmen/pfad.ts", import.meta.url));
const DATEIEN = /\/apps\/web\/src\/(?:components|lib|openbuch|routes)\/.+\.tsx?$/;
/** Anmeldung und eigene Schnittstelle der Routen haben keine Firma; das Teilen-Ziel bestimmt der Service Worker */
const AUSGENOMMEN = /\/src\/routes\/api\//;

type Knoten = { type: string; start: number; end: number } & Record<string, unknown>;

const istKnoten = (wert: unknown): wert is Knoten => typeof wert === "object" && wert !== null && typeof (wert as Knoten).type === "string";
const kinder = (knoten: Knoten): Knoten[] =>
  Object.values(knoten)
    .flatMap((wert) => (Array.isArray(wert) ? wert : [wert]))
    .filter(istKnoten);

function anfang(knoten: Knoten): string | null {
  if (knoten.type === "Literal" && typeof knoten.value === "string") return knoten.value;
  if (knoten.type !== "TemplateLiteral") return null;
  const [erstes] = knoten.quasis as { value: { cooked?: string } }[];
  return erstes?.value.cooked ?? null;
}

const FUNKTION = /Function|^MethodDefinition$/;
const adresse = (text: string | null): boolean => !!text?.startsWith("/api/") && !text.startsWith("/api/auth/");

/** Stellen im übersetzten Quelltext; wirft bei einer Adresse außerhalb jeder Funktion, sie hätte die Firma des ersten Aufrufs */
export function adressenFinden(program: unknown, datei: string): { start: number; end: number }[] {
  const suchen = (knoten: Knoten, inFunktion: boolean): { start: number; end: number }[] => {
    if (adresse(anfang(knoten))) {
      if (!inFunktion)
        throw new Error(`${datei}: Eine Adresse unter /api gehört in eine Funktion, sonst gilt sie für die falsche Firma (openbuch/vite-firmenpfad.ts).`);
      return [{ start: knoten.start, end: knoten.end }];
    }
    const innen = inFunktion || FUNKTION.test(knoten.type);
    return kinder(knoten).flatMap((kind) => suchen(kind, innen));
  };
  return suchen(program as Knoten, false);
}

export function firmenpfadEinsetzen(code: string, datei: string): string | null {
  if (!code.includes("/api/")) return null;
  const { program, errors } = parseSync(datei.replace(/\.tsx?$/, ".js"), code);
  if (errors.length > 0) throw new Error(`${datei}: ${errors[0]!.message}`);
  const stellen = adressenFinden(program, datei).sort((a, b) => a.start - b.start);
  if (stellen.length === 0) return null;
  const teile = stellen.map(({ start, end }, i) => `${code.slice(stellen[i - 1]?.end ?? 0, start)}__mitFirmenpfad(${code.slice(start, end)})`);
  return `import { mitFirmenpfad as __mitFirmenpfad } from ${JSON.stringify(HELFER)};\n${teile.join("")}${code.slice(stellen.at(-1)!.end)}`;
}

export function openbuchFirmenpfad(): Plugin {
  return {
    name: "openbuch-firmenpfad",
    // Nach dem Übersetzen: JSX, TypeScript und die Aufteilung von TanStack Start sind da schon gewöhnliches JavaScript
    enforce: "post",
    transform: {
      filter: { id: /\/apps\/web\/src\// },
      handler(code, id) {
        const [datei] = id.split("?") as [string];
        if (!DATEIEN.test(datei) || AUSGENOMMEN.test(datei) || datei === HELFER) return null;
        const neu = firmenpfadEinsetzen(code, datei);
        return neu === null ? null : { code: neu, map: null };
      },
    },
  };
}
