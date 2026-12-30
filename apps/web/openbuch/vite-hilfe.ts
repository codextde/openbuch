import { parseSync, type Plugin } from "vite";
import { hilfeLinks, uebrigeLinks } from "./hilfe-links.ts";

/** Führt die Links auf die Doku von Haben in die Hilfe der Installation, siehe hilfe-links.ts; in jedem Build, auch dem für die E2E-Tests */
export function openbuchHilfe(): Plugin {
  return {
    name: "openbuch-hilfe",
    enforce: "pre",
    transform: {
      filter: { id: /\.tsx?(?:\?.*)?$/ },
      handler(code, id) {
        const datei = id.split("?")[0]!;
        if (datei.includes("/node_modules/")) return null;
        const neu = hilfeLinks(code, datei, (quelle) => parseSync(datei, quelle).program);
        return neu === null ? null : { code: neu, map: null };
      },
    },
    generateBundle(_, bundle) {
      for (const teil of Object.values(bundle)) {
        const [link] = teil.type === "chunk" ? uebrigeLinks(teil.code) : [];
        if (link) this.error(`${teil.fileName}: ${link} führt noch zur Doku von Haben statt in die Hilfe (openbuch/hilfe-links.ts)`);
      }
    },
  };
}
