import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { parseSync } from "vite";
import { quelltextUmbenennen, standardfarbe, textUmbenennen, unberuehrt } from "./marke.ts";

const parse = (code: string) => parseSync("x.tsx", code).program;

test("der Programmname wird ersetzt, das Haben der Buchführung bleibt", () => {
  const datei = "/apps/web/src/components/X.tsx";
  expect(textUmbenennen("Haben rechnet Minijobs ab.", datei)).toBe("OpenBuch rechnet Minijobs ab.");
  expect(textUmbenennen("ein Haben-Konto", datei)).toBe("ein OpenBuch-Konto");
  expect(textUmbenennen("Verfahren Habens", datei)).toBe("Verfahren OpenBuchs");
  for (const text of [
    "Haben",
    "Soll und Haben",
    "Soll/Haben-Kennzeichen",
    "Haben (EUR)",
    "Haben kumuliert (EUR)",
    "Haben (Eingänge)",
    "Soll an Haben auf frei gewählten Konten",
    "zu jedem Konto Soll, Haben und Saldo",
    "Unter „Haben“ steht ",
    " noch Eingang (etwa CRDT, H, Haben).",
    "Umsatz im Haben",
    "Guthaben",
    "X-Haben-Hinweis",
    "\n  Haben\n",
  ])
    expect(textUmbenennen(text, datei)).toBe(text);
  expect(textUmbenennen("Haben", "/apps/web/src/lib/produktname.ts")).toBe("OpenBuch");
  expect(textUmbenennen("Haben ", datei)).toBe("OpenBuch ");
});

test("nur Text wird geändert, keine Namen, Importe und Kommentare", () => {
  const code = `import { x } from "./Haben.ts";
// Haben
const Haben = \`Haben zeigt \${x} in Haben\`;
export const a = <p title="Haben prüft">Haben {Haben} fertig in Haben.</p>;
export const zelle = \`Haben Zeile \${x}\`;
`;
  expect(quelltextUmbenennen(code, "/x.tsx", parse)).toBe(`import { x } from "./Haben.ts";
// Haben
const Haben = \`OpenBuch zeigt \${x} in OpenBuch\`;
export const a = <p title="OpenBuch prüft">OpenBuch {Haben} fertig in OpenBuch.</p>;
export const zelle = \`Haben Zeile \${x}\`;
`);
});

test("ausgenommen sind nur Austauschformate, Tests und eigene Dateien", () => {
  expect(unberuehrt("/srv/openbuch/apps/web/src/components/X.tsx")).toBe(false);
  expect(unberuehrt("/srv/openbuch/packages/core/src/index.ts")).toBe(false);
  for (const datei of ["web/src/openbuch/Herkunft.tsx", "web/openbuch/marke.ts", "web/src/server/modules/archiv/export-readme.ts", "web/src/lib/x.test.ts"])
    expect(unberuehrt(`/srv/openbuch/apps/${datei}`)).toBe(true);
});

test("die Farbe ab Werk ist Ozean, im Quelltext steht weiter Wald", async () => {
  const web = fileURLToPath(new URL("../", import.meta.url));
  const gebaut = async (datei: string) => standardfarbe(await readFile(join(web, datei), "utf8"), `/srv/openbuch/apps/web/${datei}`);
  expect(await gebaut("src/lib/theme.ts")).toContain('DEFAULT_THEME: ThemeId = "ozean"');
  expect(await gebaut("src/routes/__root.tsx")).toContain("#131C2B");
  expect(standardfarbe("x", "/srv/openbuch/apps/web/src/lib/x.ts")).toBe("x");
  expect(() => standardfarbe("x", "/srv/openbuch/apps/web/src/lib/theme.ts")).toThrow("Farbe ab Werk");
});
