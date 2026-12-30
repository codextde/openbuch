/** Dieselben Texte wie im Server-Bundle (apps/web/vite.config.ts) für die Skripte, die laufzeit.ts mit Bun bündelt: Name und Links auf die Hilfe */
import { readFileSync } from "node:fs";
import { parseSync } from "oxc-parser";
import { hilfeLinks } from "../../apps/web/openbuch/hilfe-links.ts";
import { quelltextUmbenennen } from "../../apps/web/openbuch/marke.ts";

export function openbuchTexte(): Bun.BunPlugin {
  return {
    name: "openbuch-texte",
    setup(build) {
      build.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
        const quelle = readFileSync(path, "utf8");
        const loader = path.endsWith("x") ? "tsx" : "ts";
        if (path.includes("/node_modules/")) return { contents: quelle, loader };
        const parse = (code: string) => parseSync(path, code).program;
        const benannt = quelltextUmbenennen(quelle, path, parse) ?? quelle;
        return { contents: hilfeLinks(benannt, path, parse) ?? benannt, loader };
      });
    },
  };
}
