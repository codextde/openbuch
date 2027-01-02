import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { ecdsaPasst, tseSeriennummer } from "../signatur/pruefen.ts";
import { testEpson } from "../test/epson.ts";
import { testaussteller, testschluessel, testzertifikat } from "../test/signieren.ts";
import { WURZELN } from "../test/wurzeln.ts";
import { AUSSTELLER } from "./aussteller.ts";
import { ausstellerVon, pruefeEchtheit } from "./echtheit.ts";
import { epsonVerbindung } from "./epson.ts";
import type { TseStand } from "./schnittstelle.ts";
import { liesZertifikate } from "./zertifikat.ts";

/* Nur was die PKI einer zertifizierten TSE unterschrieben hat, verkauft echt. Hier gilt die Liste, mit der OpenBuch ausgeliefert wird */

const HEUTE = "2027-01-04";

function stand(werte: Partial<TseStand> = {}): TseStand {
  const schluessel = testschluessel();
  return {
    umgebung: "echt",
    bereit: true,
    hinweis: "",
    seriennummer: tseSeriennummer(schluessel.oeffentlich),
    schluessel: schluessel.oeffentlich,
    algorithmus: schluessel.algorithmus,
    zeitformat: "unixTime",
    zertifikat: testzertifikat(schluessel.oeffentlich, testaussteller()),
    zertifikatBis: "2031-12-31",
    bsiId: "BSI-K-TR-0999-2026",
    ...werte,
  };
}

describe("Echte TSE", () => {
  it("kennt nur Aussteller, deren Zertifikat eine veröffentlichte Wurzel unterschrieben hat", () => {
    const wurzeln = WURZELN.flatMap((text) => liesZertifikate(text));
    expect(AUSSTELLER).toHaveLength(7);
    for (const { name, zertifikat } of AUSSTELLER) {
      const [stelle] = liesZertifikate(zertifikat);
      const wurzel = wurzeln.find((w) => w.inhaber.equals(stelle!.aussteller));
      expect(stelle!.bis! > HEUTE, name).toBe(true);
      expect(wurzel && ecdsaPasst(wurzel.schluessel, stelle!.unterschrieben, "sha384", stelle!.signatur), name).toBe(true);
    }
  });

  it("nimmt keine selbst gebaute TSE, auch wenn sie sich mit einer Nummer des BSI schmückt", async () => {
    const epson = await testEpson({ beschreibung: "BSI-K-TR-0999-2026", zustand: "INITIALIZED" });
    try {
      const gefunden = await epsonVerbindung(
        { host: "127.0.0.1", port: epson.port, geraet: "local_TSE" },
        { timeAdminPin: "22222" },
        { erwartet: null, zeitgeber: { uhr: () => new Date("2027-01-04T10:00:00Z"), letzteZeit: () => Promise.resolve(null) } },
      ).stand();
      expect(gefunden.umgebung).toBe("echt");
      expect(() => pruefeEchtheit(gefunden, HEUTE)).toThrow("Den Aussteller dieses Zertifikats kennt OpenBuch nicht");
    } finally {
      await epson.schliesse();
    }
  });

  it("nimmt kein Zertifikat, das den Namen eines bekannten Ausstellers nur nennt", () => {
    for (const { name } of AUSSTELLER) {
      const schluessel = testschluessel();
      const faelschung = testzertifikat(schluessel.oeffentlich, testaussteller(name));
      expect(ausstellerVon(faelschung, schluessel.oeffentlich), name).toBeNull();
    }
  });

  it("nimmt weder ein fremdes noch ein abgelaufenes Zertifikat, noch eine Seriennummer, die nicht zum Schlüssel passt", () => {
    expect(() => pruefeEchtheit(stand({ zertifikat: stand().zertifikat }), HEUTE)).toThrow("gehört nicht zu dieser TSE");
    expect(() => pruefeEchtheit(stand({ zertifikat: "" }), HEUTE)).toThrow("gehört nicht zu dieser TSE");
    expect(() => pruefeEchtheit(stand({ seriennummer: "0".repeat(64) }), HEUTE)).toThrow("Seriennummer passt nicht");
    const alt = testschluessel();
    const abgelaufen = stand({
      schluessel: alt.oeffentlich,
      seriennummer: tseSeriennummer(alt.oeffentlich),
      zertifikat: testzertifikat(alt.oeffentlich, testaussteller(), { bis: "20261231" }),
    });
    expect(() => pruefeEchtheit(abgelaufen, HEUTE)).toThrow("abgelaufen, am 31.12.2026");
    // Eine Testkasse braucht keinen bekannten Aussteller, alles andere schon
    expect(() => pruefeEchtheit(stand({ umgebung: "test" }), HEUTE)).not.toThrow();
    expect(() => pruefeEchtheit(stand({ umgebung: "test", zertifikat: stand().zertifikat }), HEUTE)).toThrow("gehört nicht zu dieser TSE");
  });
});

describe("Nachbauten für Tests", () => {
  const src = fileURLToPath(new URL("../../../../", import.meta.url));
  const quellen = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((datei) => /\.tsx?$/.test(datei) && !/\.test\.tsx?$/.test(datei))
    .map((datei) => join(src, datei));

  it("lädt kein Modul, das ausgeliefert wird", () => {
    const fremde = quellen
      .filter((datei) => !relative(src, datei).includes("modules/ladenkasse/test/"))
      .filter((datei) => /ladenkasse\/test\/|from "(?:\.\.?\/)+test\/(?:fiskaly|epson|karte|laden|signieren|wurzeln)\.ts"/.test(readFileSync(datei, "utf8")));
    expect(fremde.map((datei) => relative(src, datei))).toEqual([]);
  });

  it("schaltet die Ladenkasse über keine Umgebungsvariable um", () => {
    const ladenkasse = quellen.filter((datei) => /modules\/ladenkasse\/(?!test\/)|openbuch\/ladenkasse\//.test(relative(src, datei)));
    expect(ladenkasse.length).toBeGreaterThan(40);
    for (const datei of ladenkasse) expect(readFileSync(datei, "utf8"), datei).not.toMatch(/process\.env|import\.meta\.env|\benv\./);
  });

  it("bleibt aus dem Image draußen: Gebaut wird es ohne e2e/aot-vorab.ts, und der Build bricht an jedem Nachbau ab", async () => {
    const wurzel = join(src, "../../..");
    expect(readFileSync(join(wurzel, "Containerfile"), "utf8")).not.toMatch(/--vorab|E2E_/);
    const { ohneTestnachbau } = await import("../../../../../openbuch/vite-testnachbau.ts");
    const { load } = ohneTestnachbau() as { load: { handler: (id: string) => unknown } };
    expect(() => load.handler(fileURLToPath(new URL("../test/fiskaly.ts", import.meta.url)))).toThrow("nur für Tests");
    expect(readFileSync(join(src, "../vite.config.ts"), "utf8")).toContain("ohneTestnachbau()");
  });
});
