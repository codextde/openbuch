/**
 * Bereitet docs/ für die eingebaute Hilfe vor (website/quelle/, nicht im Repository): eigener Name, eigene Startseite,
 * Links auf die Hilfe selbst. Die Dateien in docs/ bleiben, wie sie sind, damit Änderungen aus Haben ohne Konflikte ankommen.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { anker } from "./anker.ts";
import { ERSETZUNGEN } from "./ersetzungen.ts";
import { hilfeUmbenennen } from "./umbenennen.ts";

/** Die Startseite der Hilfe; sie ersetzt docs/index.md, die Werbeseite des Originals */
const STARTSEITE = "hilfe.md";

/** Nur für das gehostete Angebot des Originals */
const OHNE = ["gehostet-agb.md", "gehostet-avv.md"];

/** Seiten über Bau und Planung des Originals: Dort bleibt der Name, und ein Hinweis sagt, wo man ist */
export const PROJEKT = /^(?:adr\/|agentic-engineering|architektur|entwicklung|mitwirken|regeln-skripte|releases|roadmap)/;

/** Schreibt über das Original und sein Verhältnis zu OpenBuch: Name bleibt, ohne Hinweis */
const HERKUNFT = "unterschiede-zu-haben.md";

const HINWEIS = `> [!NOTE] Seite aus dem Projekt Haben
> OpenBuch baut auf [Haben](https://github.com/Speicherstadt/haben) auf. Im Quelltext heißt das Programm weiter so, und auf dieser Seite auch. Was hier zu Abläufen, Terminen und Zuständigen steht, meint das Original; siehe [Unterschiede zu Haben](${HERKUNFT}).`;

const UEBERSCHRIFT = /^(#{1,6} +)(.+?)(\s*\{[^{}]*\})?\s*$/;

/** Behält die Anker der Überschriften, die mit dem Namen des Programms anders hießen: Links aus App und Doku treffen weiter */
function ankerFesthalten(alt: string, neu: string): string {
  const vorher = alt.split("\n");
  const vergeben = new Set<string>();
  // let: ob die Zeile in einem Codeblock steht, hängt von allen Zeilen davor ab
  let imCode = false;
  return neu
    .split("\n")
    .map((zeile, i) => {
      const quelle = vorher[i]!;
      if (/^\s*(?:```|~~~)/.test(quelle)) imCode = !imCode;
      const ueberschrift = imCode ? null : UEBERSCHRIFT.exec(quelle);
      if (!ueberschrift) return zeile;
      const id = anker(ueberschrift[2]!, vergeben);
      vergeben.add(id);
      return quelle === zeile || ueberschrift[3] ? zeile : `${zeile.trimEnd()} { id="${id}" }`;
    })
    .join("\n");
}

/** Schließt Sprünge zwischen den Stufen (# und gleich darunter ###): Hilfstechnik liest daraus die Gliederung der Seite */
function stufenSchliessen(text: string): string {
  const offen: number[] = [];
  // let: ob die Zeile in einem Codeblock steht, hängt von allen Zeilen davor ab
  let imCode = false;
  return text
    .split("\n")
    .map((zeile) => {
      if (/^\s*(?:```|~~~)/.test(zeile)) imCode = !imCode;
      const stufe = imCode ? undefined : /^(#{1,6}) /.exec(zeile)?.[1]?.length;
      if (!stufe || (offen.length === 0 && stufe > 1)) return zeile;
      while (offen.length > 0 && offen.at(-1)! >= stufe) offen.pop();
      offen.push(stufe);
      return zeile.replace(/^#+/, "#".repeat(offen.length));
    })
    .join("\n");
}

/** Hinter die erste Überschrift; im Front Matter ist # ein Kommentar */
const nachDerUeberschrift = (text: string, kasten: string) =>
  text.replace(/^(---\r?\n[\s\S]*?\n---\r?\n[\s\S]*?)?^(# .+)$/m, (_, davor = "", titel: string) => `${davor}${titel}\n\n${kasten}`);

/** Eine Seite aus docs/, wie sie die Hilfe zeigt; `datei` ab docs/ */
export function seiteFuerHilfe(datei: string, roh: string): string {
  const ersetzt = (ERSETZUNGEN[datei] ?? []).reduce((stand, [vorher, nachher]) => {
    if (!stand.includes(vorher)) throw new Error(`docs/${datei}: „${vorher}“ steht dort nicht mehr (website/openbuch/ersetzungen.ts)`);
    return stand.replace(vorher, () => nachher);
  }, roh);
  const text = ersetzt.replaceAll(`](${STARTSEITE}`, "](index.md");
  if (datei === HERKUNFT) return text;
  if (!PROJEKT.test(datei)) return ankerFesthalten(text, hilfeUmbenennen(text));
  return nachDerUeberschrift(text, datei.startsWith("adr/") ? HINWEIS.replace("(unterschiede", "(../unterschiede") : HINWEIS);
}

/** Alle Markdown-Dateien der Hilfe ab docs/ und unter welchem Namen sie erscheinen */
export function hilfeSeiten(docs: string): { quelle: string; seite: string }[] {
  return readdirSync(docs, { recursive: true, encoding: "utf8" })
    .map((datei) => datei.replaceAll("\\", "/"))
    .filter((datei) => datei.endsWith(".md") && datei !== "index.md" && !OHNE.includes(datei))
    .sort()
    .map((quelle) => ({ quelle, seite: quelle === STARTSEITE ? "index.md" : quelle }));
}

/** Aufnahmen von OpenBuch unter den Namen aus docs/; mit einer dunklen Fassung (…-dunkel.png) zeigt die Seite beide */
const BILDER = join(import.meta.dirname, "bilder");

function bilderEinsetzen(text: string): string {
  return text.replace(/<img src="([\w-]+)\.png"([^>]*)>/g, (bild, name: string, angaben: string) =>
    existsSync(join(BILDER, `${name}-dunkel.png`)) ? `<img src="${name}.png#only-light"${angaben}>\n<img src="${name}-dunkel.png#only-dark"${angaben}>` : bild,
  );
}

export function quelleSchreiben(docs: string, ziel: string): void {
  rmSync(ziel, { recursive: true, force: true });
  mkdirSync(ziel, { recursive: true });
  const bilder = new Set<string>();
  for (const { quelle, seite } of hilfeSeiten(docs)) {
    const text = stufenSchliessen(bilderEinsetzen(seiteFuerHilfe(quelle, readFileSync(join(docs, quelle), "utf8"))));
    mkdirSync(dirname(join(ziel, seite)), { recursive: true });
    writeFileSync(join(ziel, seite), text);
    for (const [, bild] of text.matchAll(/(?:src="|\]\()([\w-]+\.png)/g)) bilder.add(bild!);
  }
  for (const bild of bilder) cpSync([BILDER, docs].map((ordner) => join(ordner, bild)).find(existsSync) ?? join(docs, bild), join(ziel, bild));
  cpSync(join(docs, "assets"), join(ziel, "assets"), { recursive: true });
  for (const skript of readdirSync(join(ziel, "assets/javascripts"))) {
    const pfad = join(ziel, "assets/javascripts", skript);
    writeFileSync(pfad, hilfeUmbenennen(readFileSync(pfad, "utf8")));
  }
  // Das Zeichen von OpenBuch statt des „H“
  cpSync(join(docs, "../apps/web/public/favicon.svg"), join(ziel, "assets/icon.svg"));
}
