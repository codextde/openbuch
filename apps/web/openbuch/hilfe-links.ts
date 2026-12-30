/**
 * Haben verlinkt seine Doku unter https://haben.app/, an einigen Stellen auch die Dateien auf GitHub. In OpenBuch führt beim Bauen jeder dieser Links in die Hilfe der
 * Installation (/hilfe/, website/openbuch); der Quelltext bleibt, damit Änderungen aus dem Original ohne Konflikte ankommen.
 * `https://haben.app/ns/…` sind Kennungen eines Protokolls und bleiben.
 */
import { istKnoten, textstellen } from "./marke.ts";

const DOKU = /https:\/\/haben\.app\/(?!ns\/)/g;
const DOKU_AUF_GITHUB = /https:\/\/github\.com\/(?:Speicherstadt\/haben|codextde\/openbuch)\/blob\/main\/docs\/([\w-]+)\.md/g;

/** Texte, die das Haus verlassen oder in einem Terminal stehen: Dort gehört die ganze Adresse der Installation davor */
export const MIT_ADRESSE = [
  "server/modules/api/openapi.ts",
  "server/modules/archiv/vollexport-cli.ts",
  "server/modules/umstellung/cli.ts",
  "server/modules/verfahrensdoku/texte.ts",
];
const ADRESSE = '(process.env.BETTER_AUTH_URL ?? "").replace(/\\/+$/, "") + "/hilfe/"';

/** Womit sich OpenBuch bei KI-Anbietern meldet; als „haben.app“ zählten die Anfragen zum Original */
const ABSENDER = /(["'`])https:\/\/haben\.app\1/g;
const QUELLCODE = "https://github.com/codextde/openbuch";

export function hilfeLinks(code: string, datei: string, parse: (code: string) => unknown): string | null {
  if (datei.endsWith(".test.ts")) return null;
  const doku = code.replace(DOKU_AUF_GITHUB, "https://haben.app/$1.html");
  if (!doku.includes("https://haben.app")) return null;
  const eigen = doku.replace(ABSENDER, (_, zeichen: string) => `${zeichen}${QUELLCODE}${zeichen}`);
  if (!MIT_ADRESSE.some((name) => datei.endsWith(name))) return eigen.replace(DOKU, "/hilfe/");
  const programm = parse(eigen);
  if (!istKnoten(programm)) return null;
  const stellen = textstellen(programm);
  return eigen.replace(DOKU, (url, ab: number) => {
    const stelle = stellen.find(({ start, end }) => start <= ab && ab < end);
    if (!stelle) return url;
    const zeichen = eigen[stelle.start]!;
    return zeichen === '"' || zeichen === "'" ? `${zeichen} + ${ADRESSE} + ${zeichen}` : `\${${ADRESSE}}`;
  });
}

/** Übrige Links auf die Doku des Originals in gebautem Code; dort darf keiner mehr stehen */
export const uebrigeLinks = (code: string): string[] =>
  [...code.matchAll(/https:\/\/(?:haben\.app(?!\/ns\/)|github\.com\/[\w-]+\/(?:haben|openbuch)\/blob\/main\/docs\/)[^\s"'`)]*/g)].map(([url]) => url);
