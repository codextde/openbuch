import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { hilfeLinks, MIT_ADRESSE, uebrigeLinks } from "./hilfe-links.ts";
import { dateienIn, linkProblem, WURZEL } from "./hilfe-pruefung.ts";

const parse = (code: string) => parseSync("x.tsx", code).program;

/** Was die App, ihre Pakete und die Befehle im Container an Text enthalten */
const quellen = ["apps/web/src", "packages"]
  .flatMap((ordner) => dateienIn(join(WURZEL, ordner), /\.tsx?$/))
  .filter((datei) => !/\.test\.tsx?$|testdaten/.test(datei));

/** Links auf die Hilfe in einer Datei: mit Adresse, mit /hilfe/ und Teile wie „coolify.html#updates“ neben einer Adresse */
function linksAufHilfe(code: string): string[] {
  const eigen = code.replace(/https:\/\/github\.com\/[\w-]+\/(?:haben|openbuch)\/blob\/main\/docs\/([\w-]+)\.md/g, "https://haben.app/$1.html");
  const ganze = [...eigen.matchAll(/(?:https:\/\/haben\.app|["'`]\/hilfe)\/(?!ns\/|seiten\.json)([^\s"'`)>]*)/g)].map(([, ziel]) => ziel!.replace(/\.$/, ""));
  const teile = ganze.includes("") ? [...code.matchAll(/["'`]([a-z][\w-]*\.html(?:#[^"'`\s]+)?)["'`]/g)].map(([, ziel]) => ziel!) : [];
  return [...ganze, ...teile].filter((ziel) => ziel && !ziel.includes("$"));
}

describe("Links der App in die Hilfe", () => {
  it("führen auf Seiten und Abschnitte, die es in docs/ gibt", () => {
    const gefunden = quellen.flatMap((datei) => linksAufHilfe(readFileSync(datei, "utf8")).map((ziel) => ({ datei: relative(WURZEL, datei), ziel })));
    expect(gefunden.length).toBeGreaterThan(40);
    const probleme = gefunden.flatMap(({ datei, ziel }) => {
      if (!/^[^#]+\.html(?:#|$)/.test(ziel)) return [`${datei}: ${ziel} ist keine Seite`];
      const problem = linkProblem(ziel.replace(".html", ""));
      return problem ? [`${datei}: ${problem}`] : [];
    });
    expect(probleme).toEqual([]);
  });

  it("nach dem Build zeigt keiner mehr zur Doku von Haben", () => {
    const uebrig = quellen.flatMap((datei) => uebrigeLinks(hilfeLinks(readFileSync(datei, "utf8"), datei, (code) => parseSync(datei, code).program) ?? ""));
    expect(uebrig).toEqual([]);
  });
});

describe("Umschreiben beim Bauen (hilfe-links.ts)", () => {
  it("im Browser relativ, damit der Link in jeder Installation und ohne Internet geht", () => {
    expect(hilfeLinks('const DOCS = "https://haben.app/webhooks.html#pruefen";', "/web/src/components/X.tsx", parse)).toBe(
      'const DOCS = "/hilfe/webhooks.html#pruefen";',
    );
    expect(hilfeLinks('const D = "https://github.com/Speicherstadt/haben/blob/main/docs/bank.md#abruf";', "/web/src/x.tsx", parse)).toBe(
      'const D = "/hilfe/bank.html#abruf";',
    );
    expect(hilfeLinks('const x = "https://example.org";', "/web/src/components/X.tsx", parse)).toBeNull();
  });

  it("Protokollkennungen bleiben, und KI-Anbieter sehen OpenBuch als Absender", () => {
    const kennung = 'export const SYNC_PREFIX = "https://haben.app/ns/sync/";';
    expect(hilfeLinks(kennung, "/web/src/server/modules/carddav/eigenschaften.ts", parse)).toBe(kennung);
    expect(hilfeLinks('h["HTTP-Referer"] = "https://haben.app";', "/web/src/x.ts", parse)).toBe('h["HTTP-Referer"] = "https://github.com/codextde/openbuch";');
  });

  it("in Mails, Schnittstelle, Terminal und Dokumenten mit der Adresse der Installation", () => {
    const code = `const kurz = "Siehe https://haben.app/a.html#b."; const lang = \`Siehe \${1} https://haben.app/c.html\`;`;
    const neu = hilfeLinks(code, "/web/src/server/modules/umstellung/cli.ts", parse)!;
    const texte = new Function("process", `${neu} return [kurz, lang];`)({ env: { BETTER_AUTH_URL: "https://buch.example.de/" } });
    expect(texte).toEqual(["Siehe https://buch.example.de/hilfe/a.html#b.", "Siehe 1 https://buch.example.de/hilfe/c.html"]);
  });

  it.each(MIT_ADRESSE)("%s verlinkt die Doku noch und lässt sich umschreiben", (name) => {
    const datei = join(WURZEL, "apps/web/src", name);
    const neu = hilfeLinks(readFileSync(datei, "utf8"), datei, parse)!;
    expect(neu).toContain("process.env.BETTER_AUTH_URL");
    expect(parseSync(datei, neu).errors).toEqual([]);
  });
});
