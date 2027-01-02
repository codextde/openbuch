import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { splitCsv } from "../../csv.ts";
import { DSFINVK_DTD, DSFINVK_DTD_DATEI } from "./dtd.ts";
import { dsfinvkExport, type DsfinvkKassentag } from "./schreiben.ts";
import { DSFINVK_DATEIEN } from "./tabellen.ts";

/** index.xml aus dem Paket zur DSFinV-K 2.4 des BZSt, unverändert */
const AMTLICH = readFileSync(new URL("../../../test-fixtures/dsfinvk-2.4-index.xml", import.meta.url), "utf8");
const zeilen = (xml: string) =>
  xml
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/)
    .map((z) => z.trim());

const xmllint = (() => {
  try {
    execFileSync("xmllint", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const tag = (zertifikat = "MIIB"): DsfinvkKassentag => ({
  abschluss: { Z_KASSE_ID: "OB-1", Z_ERSTELLUNG: "2027-01-04T18:00:00+01:00", Z_NR: 1 },
  zertifikate: new Map([[1, zertifikat]]),
  zeilen: {
    tse: [{ TSE_ID: 1, TSE_SERIAL: "ab" }],
    vat: [{ UST_SCHLUESSEL: 1, UST_SATZ: 1900, UST_BESCHR: "Allgemein" }],
    lines: [{ BON_ID: "1", POS_ZEILE: "1", ARTIKELTEXT: 'Brot "Dorf"; 1 kg\r\nfrisch', MENGE: 2000, STK_BR: -5 }],
    datapayment: [{ BON_ID: "1", ZAHLART_TYP: "Bar", BASISWAEH_BETRAG: 123_456 }],
  },
});
const gelesen = (csv: string) => {
  const [kopf, ...rest] = splitCsv(csv, ";").rows.filter((z) => z.length > 1);
  return rest.map((z) => Object.fromEntries(kopf!.map((name, i) => [name, z[i]])));
};

describe("Export nach DSFinV-K 2.4", () => {
  it("beschreibt Dateien und Felder Zeile für Zeile wie die amtliche index.xml", () => {
    const index = dsfinvkExport({ name: "", ort: "" }, []).get("index.xml")!;
    expect(zeilen(index)).toEqual(zeilen(AMTLICH));
  });

  it("legt die DTD bei, auf die sie verweist, Byte für Byte", () => {
    expect(createHash("sha256").update(DSFINVK_DTD).digest("hex")).toBe("af3d4c5a19e991f2d8c53995bc708680bbd7ff9326fde539c55b7e2c63f848a2");
    expect(AMTLICH).toContain(`SYSTEM "${DSFINVK_DTD_DATEI}"`);
  });

  it.runIf(xmllint)("ist gegen diese DTD gültig, auch mit Sonderzeichen im Namen", () => {
    const ordner = mkdtempSync(join(tmpdir(), "dsfinvk-"));
    try {
      const dateien = dsfinvkExport({ name: "Muster & Söhne <Laden>", ort: "Köln" }, [tag("M".repeat(2500))]);
      for (const [name, inhalt] of dateien) writeFileSync(join(ordner, name), inhalt);
      // Die DTD selbst ist an einer Stelle mehrdeutig; das meldet xmllint als Hinweis und endet trotzdem mit 0
      expect(spawnSync("xmllint", ["--noout", "--valid", join(ordner, "index.xml")]).status).toBe(0);
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });

  it("schreibt alle 20 Dateien mit Kopfzeile, auch die leeren", () => {
    const dateien = dsfinvkExport({ name: "Laden", ort: "Ort" }, [tag()]);
    expect([...dateien.keys()]).toEqual(["index.xml", DSFINVK_DTD_DATEI, ...DSFINVK_DATEIEN.map((d) => `${d}.csv`)]);
    expect(DSFINVK_DATEIEN).toHaveLength(20);
    expect(dateien.get("slaves.csv")).toMatch(/^Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;TERMINAL_ID;[A-Z_;]+\r\n$/);
  });

  it("schreibt Beträge mit Komma, Mengen mit drei Stellen und Texte ohne Umbruch", () => {
    const dateien = dsfinvkExport({ name: "Laden", ort: "Ort" }, [tag()]);
    expect(gelesen(dateien.get("lines.csv")!)).toMatchObject([
      { Z_KASSE_ID: "OB-1", Z_NR: "1", ARTIKELTEXT: 'Brot "Dorf"; 1 kg frisch', MENGE: "2,000", STK_BR: "-0,05", GTIN: "" },
    ]);
    expect(gelesen(dateien.get("datapayment.csv")!)[0]).toMatchObject({ BASISWAEH_BETRAG: "1234,56" });
    expect(gelesen(dateien.get("vat.csv")!)[0]).toMatchObject({ UST_SATZ: "19,00" });
    expect(() => dsfinvkExport({ name: "", ort: "" }, [{ ...tag(), zeilen: { datapayment: [{ BASISWAEH_BETRAG: 1.5 }] } }])).toThrow("Keine ganze Zahl");
  });

  it("verteilt ein langes Zertifikat auf weitere Felder und beschreibt sie", () => {
    const zertifikat = `${"A".repeat(1000)}${"B".repeat(1000)}CC`;
    const dateien = dsfinvkExport({ name: "", ort: "" }, [tag(zertifikat)]);
    const [tse] = gelesen(dateien.get("tse.csv")!);
    expect([tse!.TSE_ZERTIFIKAT_I, tse!.TSE_ZERTIFIKAT_II, tse!.TSE_ZERTIFIKAT_III].join("")).toBe(zertifikat);
    expect(dateien.get("index.xml")).toContain("<Name>TSE_ZERTIFIKAT_III</Name>");
    expect(dsfinvkExport({ name: "", ort: "" }, [tag()]).get("index.xml")).not.toContain("TSE_ZERTIFIKAT_III");
  });
});
