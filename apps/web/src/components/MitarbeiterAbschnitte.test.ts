import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import { type AbschnittProps, Beschaeftigung } from "./MitarbeiterAbschnitte.tsx";
import { NEUER_MITARBEITER } from "./mitarbeiter-pruefung.ts";

const leer = () => ({ value: "", onChange: () => {} });

function zeichne(kostenstellen: readonly KostenstellenWahlwert[]) {
  const props = {
    w: NEUER_MITARBEITER,
    gelesen: NEUER_MITARBEITER,
    kassen: { kostenstellen },
    kurzfristigVorher: [],
    set: () => {},
    text: leer,
    feld: leer,
    error: () => undefined,
  };
  return renderToStaticMarkup(createElement(Beschaeftigung, { ...(props as unknown as AbschnittProps), arten: ["beschaeftigt"] }));
}

describe("Kostenstelle in den Stammdaten", () => {
  it("sagt am Feld, wer den Lohn darüber sieht, und schweigt ohne Kostenstellen", () => {
    const html = zeichne([{ id: "GF", dimension: "kost1", code: "GF", name: "Geschäftsführung", archivedAt: null }]);
    expect(html).toContain("Wer die Buchhaltung sehen darf, sieht den Lohn dieser Kostenstelle. Hat sie nur eine Person, ist das ihr Gehalt.");
    expect(zeichne([])).not.toContain("Buchhaltung sehen darf");
  });
});
