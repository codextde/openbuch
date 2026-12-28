import { parseSync, type Plugin } from "vite";
import { quelltextUmbenennen } from "./marke.ts";

/** Setzt beim Bauen den Namen OpenBuch ein, siehe marke.ts */
export function openbuchMarke(): Plugin {
  return {
    name: "openbuch-marke",
    enforce: "pre",
    transform: {
      filter: { id: /\.tsx?(?:\?.*)?$/ },
      handler(code, id) {
        const datei = id.split("?")[0]!;
        if (datei.includes("/node_modules/")) return null;
        const neu = quelltextUmbenennen(code, datei, (quelle) => {
          const { program, errors } = parseSync(datei, quelle);
          if (errors.length > 0) throw new Error(`${datei}: ${errors[0]!.message}`);
          return program;
        });
        return neu === null ? null : { code: neu, map: null };
      },
    },
  };
}
