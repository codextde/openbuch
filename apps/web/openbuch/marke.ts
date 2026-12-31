/**
 * OpenBuch ist ein Fork von Haben. Der Quelltext nennt das Programm weiter „Haben“, damit Änderungen aus dem Original
 * ohne Konflikte übernommen werden können; erst der Build setzt in sichtbaren Texten den eigenen Namen ein. Das Haben
 * der Buchführung (Soll und Haben) bleibt stehen.
 */
export const PRODUKT = "OpenBuch";

/** Dateien, in denen ein alleinstehendes „Haben“ das Programm meint und nicht die Kontoseite */
const ALLEIN = [
  "components/MailCard.tsx",
  "components/MarkenAbsenderCard.tsx",
  "components/NavMenu.tsx",
  "components/SettingsNav.tsx",
  "lib/produktname.ts",
  "server/auth.ts",
  "server/functions/eric.ts",
  "server/modules/belege/extraction-openai.ts",
  "server/modules/betrieb/neueste-version.ts",
  "server/modules/carddav/eigenschaften.ts",
  "server/modules/finanzamt/postfach.ts",
  "server/modules/mail/mail.ts",
  "server/modules/mcp/oauth.ts",
  "server/modules/mcp/server.ts",
  "server/modules/verfahrensdoku/dokument.ts",
];

/**
 * Austauschformate bleiben mit Haben lesbar (Jahresarchiv, Instanzwechsel); die eigenen Dateien unter openbuch nennen
 * Haben nur, wo das Original gemeint ist.
 */
const UNBERUEHRT = [
  /\/modules\/archiv\/export/,
  /\/modules\/archiv\/beschreibung/,
  /\/modules\/instanzwechsel\//,
  /\/web\/(?:src\/)?openbuch\//,
  /\.test\.tsx?$/,
];

const KONTOSEITE = /(?:\b(?:Soll|S)\b[\s,/:–-]*(?:und|oder|an|minus|bzw\.)?\s*|\b(?:im|ins|vom|zum) |\bH, |^Unter „|X-)$/;
/** Dazu der Name der Erweiterung, wie man sie in den Stores der Browser findet */
const KONTOSEITE_DANACH =
  /^(?: für Mein ELSTER|-(?:Saldo|Seite|Kz|Kennzeichen|Buchung|Betrag|Konto\b(?=\s+\d))| und Soll|\/Soll| Zeile (?:\$\{)?$| \((?:EUR|Eingänge)\)| kumuliert \()/;

export function unberuehrt(datei: string): boolean {
  return UNBERUEHRT.some((muster) => muster.test(datei));
}

/** Ersetzt den Namen in einem Textstück. Steht „Haben“ allein, ist es die Überschrift einer Spalte; vor einem Wert ("Haben ${version}") das Programm */
export function textUmbenennen(text: string, datei: string): string {
  if (text.trim() === "Haben" && !/^(?:Haben | Haben)$/.test(text)) return ALLEIN.some((name) => datei.endsWith(name)) ? text.replace("Haben", PRODUKT) : text;
  return text.replace(/(?<![\p{L}\d_])Habens?(?![\p{L}\d_])/gu, (treffer, stelle: number) => {
    if (KONTOSEITE.test(text.slice(0, stelle)) || KONTOSEITE_DANACH.test(text.slice(stelle + treffer.length))) return treffer;
    return treffer === "Habens" ? `${PRODUKT}s` : PRODUKT;
  });
}

export interface Knoten {
  type: string;
  start: number;
  end: number;
  [feld: string]: unknown;
}

export const istKnoten = (wert: unknown): wert is Knoten => typeof wert === "object" && wert !== null && typeof (wert as Knoten).type === "string";

/** Stellen im Quelltext, die Text sind: Zeichenketten, Teile von Vorlagen und Text zwischen JSX-Elementen */
export function textstellen(wurzel: Knoten): { start: number; end: number }[] {
  const stellen: { start: number; end: number }[] = [];
  const offen: unknown[] = [wurzel];
  while (offen.length > 0) {
    const wert = offen.pop();
    if (Array.isArray(wert)) {
      offen.push(...wert);
      continue;
    }
    if (!istKnoten(wert)) continue;
    if (wert.type === "ImportDeclaration" || wert.type === "ExportAllDeclaration") continue;
    if ((wert.type === "Literal" && typeof wert.value === "string") || wert.type === "JSXText" || wert.type === "TemplateElement") {
      stellen.push({ start: wert.start, end: wert.end });
      continue;
    }
    for (const [feld, kind] of Object.entries(wert)) if (feld !== "parent" && kind && typeof kind === "object") offen.push(kind);
  }
  return stellen.sort((a, b) => a.start - b.start);
}

export function quelltextUmbenennen(code: string, datei: string, parse: (code: string) => unknown): string | null {
  if (unberuehrt(datei) || !/\bHabens?\b/.test(code)) return null;
  const programm = parse(code);
  if (!istKnoten(programm)) return null;
  const stellen = textstellen(programm);
  const stuecke = stellen.map(({ start, end }, i) => {
    const roh = code.slice(start, end);
    const rand = /^["'`]/.test(roh) && roh.at(-1) === roh[0] ? 1 : 0;
    const text = roh.slice(0, rand) + textUmbenennen(roh.slice(rand, roh.length - rand), datei) + roh.slice(roh.length - rand);
    return text + code.slice(end, stellen[i + 1]?.start ?? code.length);
  });
  const ergebnis = code.slice(0, stellen[0]?.start ?? code.length) + stuecke.join("");
  return ergebnis === code ? null : ergebnis;
}

/** Farbe ab Werk: Haben nimmt Wald, OpenBuch Ozean. Der Quelltext behält Wald, damit die Tests des Originals gelten */
const STANDARDFARBE = [
  { datei: "/web/src/lib/theme.ts", original: 'DEFAULT_THEME: ThemeId = "wald"', eigen: 'DEFAULT_THEME: ThemeId = "ozean"' },
  { datei: "/web/src/routes/__root.tsx", original: 'name: "theme-color", content: "#16211C"', eigen: 'name: "theme-color", content: "#131C2B"' },
];

export function standardfarbe(code: string, datei: string): string {
  const stelle = STANDARDFARBE.find((eintrag) => datei.endsWith(eintrag.datei));
  if (!stelle) return code;
  if (!code.includes(stelle.original)) throw new Error(`${datei}: „${stelle.original}“ fehlt, die Farbe ab Werk steht dort nicht mehr (openbuch/marke.ts)`);
  return code.replace(stelle.original, stelle.eigen);
}
