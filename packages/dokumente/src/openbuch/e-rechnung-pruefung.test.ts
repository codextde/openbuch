import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { eRechnungAnsicht } from "./e-rechnung-ansicht.ts";
import { pruefeERechnung } from "./e-rechnung-pruefung.ts";

/* Die Beispielrechnungen prüft die CI mit dem KoSIT-Validator (kosit-check.ts): Unsere Regeln dürfen an ihnen nichts finden */
const ORDNER = fileURLToPath(new URL("../../test-fixtures/e-rechnung", import.meta.url));
const lies = (name: string) => readFileSync(join(ORDNER, `${name}.xml`), "utf8");
const regeln = (xml: string) => pruefeERechnung(xml).map((b) => b.regel);
const SYNTAXEN = ["rechnung-19-xr-cii", "rechnung-19-xr-ubl"];

/** Ersetzt genau eine bekannte Stelle; fehlt sie, prüfte der Test nichts */
function mit(xml: string, suche: RegExp, ersatz: string): string {
  expect(suche.test(xml), String(suche)).toBe(true);
  return xml.replace(suche, ersatz);
}

describe("Prüfung einer E-Rechnung", () => {
  const dateien = readdirSync(ORDNER).filter((f) => f.endsWith(".xml"));

  it("findet an gültigen Rechnungen keinen Fehler", () => {
    const auffaellig = dateien.flatMap((f) =>
      pruefeERechnung(readFileSync(join(ORDNER, f), "utf8"))
        .filter((b) => b.stufe === "fehler")
        .map((b) => `${f}: ${b.regel} ${b.feld} ${b.wert}`),
    );
    expect(dateien.length).toBeGreaterThan(200);
    expect(auffaellig).toEqual([]);
  });

  it("meldet eine Datei, die keine E-Rechnung ist, als unlesbar", () => {
    for (const xml of ["<a/>", "kein XML", '<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>']) {
      expect(pruefeERechnung(xml)).toMatchObject([{ gruppe: "lesbar", stufe: "fehler", vorsteuer: true }]);
    }
  });

  it("nennt bei MINIMUM nur das zu kleine Profil", () => {
    const xml = mit(lies("rechnung-19-zugferd"), /urn:cen\.eu:en16931:2017(?=<)/, "urn:factur-x.eu:1p0:minimum");
    expect(pruefeERechnung(xml)).toMatchObject([{ regel: "Profil", wert: "MINIMUM", vorsteuer: false }]);
  });

  it.each(SYNTAXEN)("%s: viele Positionen und Steuersätze kosten nicht deren Produkt", (name) => {
    const vervielfacht = (xml: string, element: RegExp, anzahl: number) => xml.replace(element, (stelle) => stelle.repeat(anzahl));
    const [position, steuer] = name.endsWith("cii")
      ? [
          /<ram:IncludedSupplyChainTradeLineItem>[\s\S]*?<\/ram:IncludedSupplyChainTradeLineItem>/,
          /<ram:ApplicableTradeTax>\s*<ram:CalculatedAmount>[\s\S]*?<\/ram:ApplicableTradeTax>/,
        ]
      : [/<cac:InvoiceLine>[\s\S]*?<\/cac:InvoiceLine>/, /<cac:TaxSubtotal>[\s\S]*?<\/cac:TaxSubtotal>/];
    const start = performance.now();
    // Vorher je Steuersatz alle Positionen: 100 mal 2.000. Jede Regel meldet höchstens 20 Stellen
    const befunde = pruefeERechnung(vervielfacht(vervielfacht(lies(name), position, 2_000), steuer, 100));
    expect(performance.now() - start).toBeLessThan(10_000);
    const jeRegel = befunde.map((x) => befunde.filter((y) => y.regel === x.regel).length);
    expect(Math.max(...jeRegel)).toBe(20);
    expect(befunde.some((b) => /weitere Stellen/.test(b.feld))).toBe(true);
    // Darüber prüft OpenBuch nicht und sagt es
    expect(regeln(vervielfacht(lies(name), steuer, 101))).toEqual(["Umfang"]);
  });

  it.each(SYNTAXEN)("%s: fehlende Rechnungsnummer betrifft die Vorsteuer", (name) => {
    const xml = name.endsWith("cii")
      ? mit(lies(name), /(<rsm:ExchangedDocument>\s*<ram:ID>)[^<]+/, "$1")
      : mit(lies(name), /(<\/cbc:ProfileID>\s*<cbc:ID>)[^<]+/, "$1");
    expect(pruefeERechnung(xml)).toMatchObject([{ regel: "BR-02", gruppe: "pflichtangaben", vorsteuer: true }]);
  });

  it.each(SYNTAXEN)("%s: falscher Gesamtbetrag", (name) => {
    const xml = name.endsWith("cii")
      ? mit(lies(name), /(<ram:GrandTotalAmount[^>]*>)[^<]+/, "$11.00")
      : mit(lies(name), /(<cbc:TaxInclusiveAmount[^>]*>)[^<]+/, "$11.00");
    // Mit dem Gesamtbetrag stimmt auch der Zahlbetrag nicht mehr
    expect(regeln(xml)).toEqual(["BR-CO-15", "BR-CO-16"]);
    expect(pruefeERechnung(xml)[0]).toMatchObject({ gruppe: "rechnung", wert: "1,00\u00a0€", vorsteuer: true });
  });

  it.each(SYNTAXEN)("%s: Steuer passt nicht zum Satz", (name) => {
    const xml = name.endsWith("cii")
      ? mit(lies(name), /(<ram:ApplicableHeaderTradeSettlement>[\s\S]*?<ram:RateApplicablePercent>)19/, "$17")
      : mit(lies(name), /(<cac:TaxSubtotal>[\s\S]*?<cbc:Percent>)19(\.00)?/, "$17");
    expect(regeln(xml)).toContain("BR-CO-17");
  });

  it("nimmt einen Cent Rundung je Satz hin, zwei nicht", () => {
    const xml = lies("rechnung-19-xr-ubl");
    const steuer = Number(/<cac:TaxSubtotal>[\s\S]*?<cbc:TaxAmount[^>]*>([^<]+)/.exec(xml)![1]);
    const um = (cent: number) => regeln(mit(xml, /(<cac:TaxSubtotal>[\s\S]*?<cbc:TaxAmount[^>]*>)[^<]+/, `$1${(steuer + cent / 100).toFixed(2)}`));
    expect(um(1)).not.toContain("BR-CO-17");
    expect(um(2)).toContain("BR-CO-17");
  });

  it("meldet unbekannte Codes ohne Folgen für die Vorsteuer", () => {
    const xml = mit(mit(lies("rechnung-19-xr-ubl"), /unitCode="[^"]+"/, 'unitCode="STD"'), /(<cbc:IdentificationCode>)DE/, "$1D");
    const befunde = pruefeERechnung(xml);
    expect(befunde.map((b) => b.regel)).toEqual(["BR-CL-14", "BR-CL-23"]);
    expect(befunde.every((b) => !b.vorsteuer && b.gruppe === "codes")).toBe(true);
  });

  it("warnt vor einer IBAN mit falscher Prüfsumme", () => {
    const xml = mit(lies("rechnung-19-xr-ubl"), /(<cac:PayeeFinancialAccount>\s*<cbc:ID>)[^<]+/, "$1DE00123456780123456780");
    expect(pruefeERechnung(xml)).toMatchObject([{ regel: "BR-DE-19", stufe: "warnung" }]);
  });

  it("verlangt die Anschrift des Kunden erst über 250 €", () => {
    const ohne = (name: string) => lies(name).replace(/(<ram:BuyerTradeParty>[\s\S]*?<ram:PostalTradeAddress>)[\s\S]*?(<ram:CountryID>)/, "$1$2");
    expect(regeln(ohne("rechnung-19-xr-cii"))).toContain("§ 14 UStG");
    expect(regeln(lies("kleinbetrag-ohne-anschrift-zugferd"))).toEqual([]);
  });

  it("wertet fehlende Angaben der deutschen Fassung nur als Warnung", () => {
    const xml = mit(lies("rechnung-19-xr-ubl"), /<cbc:BuyerReference>[^<]+<\/cbc:BuyerReference>/, "");
    expect(pruefeERechnung(xml)).toMatchObject([{ regel: "BR-DE-15", stufe: "warnung", vorsteuer: false }]);
  });
});

describe("Ansicht einer E-Rechnung", () => {
  it.each(["cii", "ubl"])("%s: zeigt Parteien, Positionen, Steuern und Zahlung", (syntax) => {
    const ansicht = eRechnungAnsicht(lies(`gemischt-19-7-xr-${syntax}`));
    expect(ansicht.titel).toMatch(/^Rechnung \S+/);
    expect(ansicht.verkaeufer.map((a) => a.name)).toEqual(expect.arrayContaining(["Name", "Anschrift"]));
    expect(ansicht.steuern.map((s) => s.satz)).toEqual(expect.arrayContaining(["19\u00a0%", "7\u00a0%"]));
    expect(ansicht.zeilen.length).toBeGreaterThan(1);
    expect(ansicht.summen.at(-1)).toMatchObject({ name: "Zu zahlen", stark: true });
  });

  it("liest CII und UBL derselben Rechnung gleich", () => {
    for (const name of ["rechnung-19", "gemischt-19-7", "leitweg"])
      expect(eRechnungAnsicht(lies(`${name}-xr-ubl`))).toEqual(eRechnungAnsicht(lies(`${name}-xr-cii`)));
  });

  it("schreibt Skonto als Satz und nennt Anhänge mit ihrem Platz", () => {
    const skonto = eRechnungAnsicht(lies("skonto-xrechnung-ubl")).zahlung.find((a) => a.name === "Bedingungen")?.wert;
    expect(skonto).toMatch(/% Skonto bei Zahlung innerhalb von \d+ Tagen/);
    expect(skonto).not.toContain("#");
    const { anhaenge } = eRechnungAnsicht(lies("unterlagen-xrechnung-cii"));
    expect(anhaenge[0]).toMatchObject({ platz: 0 });
    expect(anhaenge[0]!.groesse).toBeGreaterThan(0);
  });
});
