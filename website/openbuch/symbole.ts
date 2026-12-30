/** Symbole der Karten, die Seiten von OpenBuch zusätzlich zu denen aus website/src/symbols.ts nennen */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ArrowLeftRight, BanknoteArrowUp, FileText, Hospital, Link2 } from "lucide-static";

const eigene: Record<string, string> = {
  "material-cash-plus": BanknoteArrowUp,
  "material-hospital-building": Hospital,
  "material-link-variant": Link2,
  "material-swap-horizontal": ArrowLeftRight,
};

/** Ein Name ohne eigenes Symbol bekommt ein Blatt: Daran soll der Build der App nicht scheitern */
export function symbole(bekannt: Readonly<Record<string, string>>, quelle: string): Record<string, string> {
  const texte = readdirSync(quelle).filter((datei) => datei.endsWith(".md"));
  const genannt = texte.flatMap((datei) => [...readFileSync(join(quelle, datei), "utf8").matchAll(/:((?:material|octicons|fontawesome|simple)-[\w-]+):/g)]);
  return { ...Object.fromEntries(genannt.map(([, name]) => [name!, FileText])), ...bekannt, ...eigene };
}
