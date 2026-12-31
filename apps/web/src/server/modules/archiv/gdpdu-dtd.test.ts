import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DTD_DATEI, indexXml } from "./beschreibung.ts";
import { GDPDU_DTD } from "./gdpdu-dtd.ts";

/** Nur wo es xmllint gibt (macOS, libxml2-utils) */
const xmllint = (() => {
  try {
    execFileSync("xmllint", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("DTD des Beschreibungsstandards", () => {
  it("ist die veröffentlichte Fassung, Byte für Byte", () => {
    expect(createHash("sha256").update(GDPDU_DTD).digest("hex")).toBe("691051c9828ec2bbef71527c4aa77554c09ecd49e862fc6f2bc4b14507c72a0e");
  });

  it.runIf(xmllint)("die index.xml ist gegen sie gültig", () => {
    const ordner = mkdtempSync(join(tmpdir(), "gdpdu-"));
    try {
      writeFileSync(join(ordner, DTD_DATEI), GDPDU_DTD);
      writeFileSync(
        join(ordner, "index.xml"),
        indexXml({
          name: "Muster & Söhne",
          ort: "Köln",
          jahr: 2026,
          version: "1.0",
          tabellen: [
            { path: "buchungen/journal.csv", spalten: ["Datum", "Beschreibung", "Soll", "Haben"] },
            { path: "rechnungen/positionen.csv", spalten: ["Rechnung", "Menge", "Netto"] },
          ],
        }),
      );
      const { stderr } = spawnSync("xmllint", ["--noout", "--nonet", "--valid", join(ordner, "index.xml")], { encoding: "utf8" });
      // libxml bemängelt die amtliche DTD selbst (Media nicht eindeutig, je nach Version „determinist“ oder „deterministic“);
      // die DTD bleibt Byte für Byte, wie sie veröffentlicht ist
      const meldungen = stderr.split("\n").filter((zeile) => /error/.test(zeile) && !/Content model of Media is not determinist/.test(zeile));
      expect(meldungen).toEqual([]);
    } finally {
      rmSync(ordner, { recursive: true });
    }
  });
});
