/** Seiten und Abschnitte der Hilfe für die Schnellsuche der App (apps/web/src/openbuch/hilfe/suche.ts) */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HilfeSeite } from "../../apps/web/src/openbuch/hilfe/suche.ts";
import { ueberschriften } from "./anker.ts";
import { hilfeSeiten, PROJEKT } from "./quelle.ts";

const angabe = (kopf: string, name: string) => {
  const wert = new RegExp(`^${name}:[ \\t]*(?:>-?[ \\t]*\\n((?:[ \\t]+.*\\n?)+)|(.*)$)`, "m").exec(kopf);
  const text = (wert?.[1] ?? wert?.[2] ?? "").replace(/\s+/g, " ").trim();
  return text.replace(/^"(.*)"$/, "$1").replaceAll('\\"', '"');
};

const klartext = (text: string) =>
  text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>|[`*]/g, "")
    .trim();

/** `quelle` ist der vorbereitete Ordner; Seiten über den Bau des Programms bleiben draußen, die sucht niemand beim Buchen */
export function seitenliste(quelle: string): HilfeSeite[] {
  return hilfeSeiten(quelle).flatMap(({ seite }) => {
    if (PROJEKT.test(seite)) return [];
    const text = readFileSync(join(quelle, seite), "utf8");
    const kopf = /^---\r?\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
    if (/^(?:redirect|weiterleitung):/m.test(kopf)) return [];
    const [titel, ...rest] = ueberschriften(text);
    const abschnitte = rest.filter(({ stufe }) => stufe === 2 || stufe === 3).map(({ id, text: name }): [string, string] => [id, klartext(name)]);
    return [{ seite: seite.replace(/\.md$/, ""), titel: klartext(titel?.text ?? angabe(kopf, "title")), worum: angabe(kopf, "description"), abschnitte }];
  });
}
