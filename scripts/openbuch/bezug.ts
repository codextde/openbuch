/**
 * Images und Download-Adressen zeigen im Original auf tristanteu/ und Speicherstadt/haben. Wer unseren Anleitungen folgt,
 * bekäme damit Haben statt OpenBuch. Nach jedem Merge aus Haben einmal laufen lassen; bezug.test.ts meldet, was fehlt.
 *
 *   bun scripts/openbuch/bezug.ts             ersetzt in allen Dateien, denen ein Nutzer folgt
 *   bun scripts/openbuch/bezug.ts --pruefen   zeigt nur, wo noch etwas auf Haben zeigt (Exit 1)
 *
 * Verweise auf einzelne Issues, Pull Requests und Commits bleiben: Die Nummern gibt es nur im Original.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const wurzel = join(import.meta.dirname, "../..");
const REPO = "codextde/openbuch";
const IMAGE = `ghcr.io/${REPO}`;

const PFADE = [
  "compose.yml",
  "deploy",
  "apps/firmenportal/README.md",
  "docs",
  ".github/workflows",
  "packages/elster/src/einrichten-skript.test.ts",
  "scripts/compose-generator",
  "scripts/deploy-vorlagen",
  // Entscheidungen und Angebote des Originals, keine Anleitungen
  ":!docs/adr",
  ":!docs/*.png",
  // Hier sind Haben und seine Seiten gemeint
  ":!docs/unterschiede-zu-haben.md",
];

const REGELN: [RegExp, string][] = [
  [/https:\/\/hub\.docker\.com\/r\/tristanteu\/haben(-db|-backup|-firmenportal)?(?![\w-])/g, `https://github.com/${REPO}/pkgs/container/openbuch$1`],
  [/(?:docker\.io\/)?tristanteu\/haben(-db|-backup|-firmenportal|-(?=\$))?(?![\w-])/g, `${IMAGE}$1`],
  [/ghcr\.io\/speicherstadt\/haben(-db|-backup|-firmenportal)?(?![\w-])/g, `${IMAGE}$1`],
  [/(raw\.githubusercontent\.com|api\.github\.com\/repos)\/Speicherstadt\/haben\//g, `$1/${REPO}/`],
  [/github\.com\/Speicherstadt\/haben(\.git|\/(?:releases|blob|tree|archive|issues\/new))(?![\w-])/g, `github.com/${REPO}$1`],
  // Anleitungen; in der App führen dieselben Links in ihre eigene Hilfe (apps/web/openbuch/hilfe-links.ts)
  [/https:\/\/haben\.app\/([\w-]+)\.html/g, `https://github.com/${REPO}/blob/main/docs/$1.md`],
  [/(<Project>|^home: )https:\/\/haben\.app\//gm, `$1https://github.com/${REPO}`],
  [/github\.com\/Speicherstadt\/haben\/(?:issues|discussions(?:\/categories\/[\w-]+)?)(?=[\s)"'<>`]|$)/gm, `github.com/${REPO}/issues`],
];

export const umstellen = (text: string) => REGELN.reduce((t, [muster, ersatz]) => t.replace(muster, ersatz), text);

/** Dateien, in denen noch etwas auf Haben zeigt, mit ihrem umgestellten Inhalt */
export function offen(): { datei: string; neu: string }[] {
  const liste = spawnSync("git", ["ls-files", "-z", "--", ...PFADE], { cwd: wurzel, encoding: "utf8" });
  if (liste.status !== 0) throw new Error(liste.stderr);
  return liste.stdout
    .split("\0")
    .filter(Boolean)
    .flatMap((datei) => {
      const alt = readFileSync(join(wurzel, datei), "utf8");
      const neu = umstellen(alt);
      return neu === alt ? [] : [{ datei, neu }];
    });
}

if (import.meta.main) {
  const nurPruefen = process.argv.includes("--pruefen");
  const treffer = offen();
  for (const { datei, neu } of treffer) {
    if (!nurPruefen) writeFileSync(join(wurzel, datei), neu);
    console.log(`${nurPruefen ? "zeigt auf Haben" : "umgestellt"}: ${datei}`);
  }
  if (nurPruefen && treffer.length > 0) process.exit(1);
}
