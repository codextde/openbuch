import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pruefeAmtlich } from "./amtliche-regeln.ts";

/* Die Beispielrechnungen nimmt der KoSIT-Validator an (kosit-check.ts) */
const ORDNER = fileURLToPath(new URL("../../test-fixtures/e-rechnung", import.meta.url));
const lies = (name: string) => readFileSync(join(ORDNER, `${name}.xml`), "utf8");
const regeln = async (xml: string) => (await pruefeAmtlich(xml))?.map((b) => `${b.regel} ${b.stufe}`);

/** Ersetzt genau eine bekannte Stelle; fehlt sie, prüfte der Test nichts */
function mit(xml: string, suche: RegExp, ersatz: string): string {
  expect(suche.test(xml), String(suche)).toBe(true);
  return xml.replace(suche, ersatz);
}

describe("Amtliche Regeln von CEN und KoSIT", () => {
  it.each(["xrechnung-cii", "xrechnung-ubl", "zugferd"])(
    "findet an gültigen Rechnungen keinen Fehler: %s",
    async (format) => {
      // Rabatte und Bruttopreise: Hier fielen Rundungen beim Vergleich der Summen auf
      const dateien = readdirSync(ORDNER).filter((d) => /^(rabatt-prozent|rabatt-brutto|korrektur-gesamtstand)/.test(d) && d.endsWith(`-${format}.xml`));
      expect(dateien.length).toBeGreaterThan(4);
      for (const datei of dateien) expect((await pruefeAmtlich(lies(datei.slice(0, -4))))?.filter((b) => b.stufe === "fehler")).toEqual([]);
    },
    60_000,
  );

  it("meldet eine falsche Summe und die Stelle", async () => {
    const xml = mit(lies("rechnung-19-xr-cii"), /(<ram:GrandTotalAmount[^>]*>)[^<]+/, "$11.00");
    const summen = "SupplyChainTradeTransaction/ApplicableHeaderTradeSettlement/SpecifiedTradeSettlementHeaderMonetarySummation";
    expect(await pruefeAmtlich(xml)).toMatchObject([
      { regel: "BR-CO-16", stufe: "fehler", sprache: "en", stellen: [summen], anzahl: 1 },
      { regel: "BR-CO-15", stufe: "fehler", text: expect.stringContaining("(BT-112)") },
    ]);
    expect(await regeln(mit(lies("rechnung-19-xr-ubl"), /(<cbc:TaxInclusiveAmount[^>]*>)[^<]+/, "$11.00"))).toContain("BR-CO-15 fehler");
  });

  it("prüft die IBAN genau", async () => {
    const xml = lies("rechnung-19-xr-cii");
    expect(await regeln(xml)).toEqual([]);
    expect(await regeln(mit(xml, /(<ram:IBANID>[A-Z]{2})\d\d/, "$100"))).toEqual(["BR-DE-19 warnung"]);
  });

  it("stuft eine Regel so ein wie die KoSIT", async () => {
    const einheit = /unitCode="[^"]+"/g;
    const [cii, zugferd] = [lies("rechnung-19-xr-cii"), lies("rechnung-19-zugferd")].map((xml) => xml.replace(einheit, 'unitCode="QUATSCH"'));
    expect(await regeln(cii!)).toEqual(["BR-CL-23 warnung"]);
    expect(await regeln(zugferd!)).toEqual(["BR-CL-23 fehler"]);
  });

  it("nennt einen Wert, der keine Zahl ist, statt abzubrechen", async () => {
    const xml = mit(lies("rechnung-19-xr-ubl"), /(<cbc:PayableAmount[^>]*>)[^<]+/, "$1viel");
    expect(await pruefeAmtlich(xml)).toContainEqual(expect.objectContaining({ regel: "XML-Schema", stufe: "fehler", sprache: "de" }));
  });

  it("fasst eine Regel über viele Stellen zusammen", async () => {
    const xml = lies("gemischt-19-7-xr-cii").replace(/unitCode="[^"]+"/g, 'unitCode="QUATSCH"');
    const [befund, ...weitere] = (await pruefeAmtlich(xml))!;
    expect(weitere).toEqual([]);
    expect(befund!.anzahl).toBeGreaterThan(1);
    expect(befund!.stellen[1]).toContain("IncludedSupplyChainTradeLineItem[2]/");
  });

  it("ist für ZUGFeRD EXTENDED und Vorstufen nicht zuständig", async () => {
    const profil = /urn:cen\.eu:en16931:2017(?=<)/;
    const xml = lies("rechnung-19-zugferd");
    expect(await pruefeAmtlich(mit(xml, profil, "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended"))).toBeNull();
    expect(await pruefeAmtlich(mit(xml, profil, "urn:factur-x.eu:1p0:minimum"))).toBeNull();
  });
});
