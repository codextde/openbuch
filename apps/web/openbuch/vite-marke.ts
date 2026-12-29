import { parseSync, type Plugin } from "vite";
import { quelltextUmbenennen, standardfarbe } from "./marke.ts";

/**
 * Setzt beim Bauen den Namen OpenBuch und die Farbe ab Werk ein, siehe marke.ts. Mit OPENBUCH_MARKE=aus bleibt „Haben“ stehen: So laufen die
 * E2E-Tests des Originals ohne Änderung.
 */
export function openbuchMarke(): Plugin {
  if (process.env.OPENBUCH_MARKE === "aus") return { name: "openbuch-marke" };
  return {
    name: "openbuch-marke",
    enforce: "pre",
    transform: {
      filter: { id: /\.tsx?(?:\?.*)?$/ },
      handler(code, id) {
        const datei = id.split("?")[0]!;
        if (datei.includes("/node_modules/")) return null;
        const gefaerbt = standardfarbe(code, datei);
        const neu = quelltextUmbenennen(gefaerbt, datei, (quelle) => {
          const { program, errors } = parseSync(datei, quelle);
          if (errors.length > 0) throw new Error(`${datei}: ${errors[0]!.message}`);
          return program;
        });
        const ergebnis = neu ?? gefaerbt;
        return ergebnis === code ? null : { code: ergebnis, map: null };
      },
    },
  };
}
