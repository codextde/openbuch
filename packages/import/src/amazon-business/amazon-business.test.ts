import { gzipSync, strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { type AmazonBusinessClient, amazonBusinessClient, amazonRechnungsdateien, einkaufKennung } from "./index.ts";
import { TESTZUGANG, type Testamazon, type Testeinkauf, testeinkauf, testPdf } from "./testeinkauf.ts";

const [VON, BIS] = [new Date("2026-11-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z")];
const einkauf = (angaben: Partial<Testeinkauf> = {}): Testeinkauf => ({
  bestellung: "302-1",
  sendung: "S1",
  am: "2026-11-30T23:30:00Z",
  posten: [1999, 501],
  ...angaben,
});
const clientZu = (amazon: Testamazon, zugang = TESTZUGANG): AmazonBusinessClient =>
  amazonBusinessClient(zugang, { fetch: testeinkauf(amazon) as unknown as typeof fetch, sleep: async () => {} });

describe("Amazon Business: Einkäufe", () => {
  it("fasst Posten je Lieferung zusammen, über alle Seiten, mit deutschem Tag", async () => {
    const amazon: Testamazon = {
      jeSeite: 1,
      einkaeufe: [einkauf(), einkauf({ sendung: "S2", verkaeufer: "Büro Nord GmbH", nummerAmUmsatz: "BN-7" }), einkauf({ gutschrift: true, posten: [501] })],
    };
    const gelesen = await clientZu(amazon).einkaeufe(VON, BIS);
    expect(gelesen.map((e) => [einkaufKennung(e), e.brutto, e.tag, e.rechnungsnummer])).toEqual([
      ["302-1/S1/rechnung", 2500, "2026-12-01", null],
      ["302-1/S2/rechnung", 2500, "2026-12-01", "BN-7"],
      ["302-1/S1/gutschrift", 501, "2026-12-01", null],
    ]);
    expect(gelesen[1]!.verkaeufer).toBe("Büro Nord GmbH");
  });

  it("fragt Rechnungsnummern in Gruppen von höchstens 25 ab", async () => {
    const viele = Array.from({ length: 30 }, (_, i) => einkauf({ bestellung: `302-${i}`, sendung: `S${i}`, nummer: `DE-${i}` }));
    const client = clientZu({ einkaeufe: viele });
    const nummern = await client.rechnungsnummern(await client.einkaeufe(VON, BIS));
    expect(nummern.size).toBe(30);
    expect(nummern.get("302-29/S29/rechnung")).toEqual(["DE-29"]);
  });

  it("hält zwei Gutschriften derselben Lieferung auseinander", async () => {
    const gutschrift = (umsatz: string) => einkauf({ gutschrift: true, umsatz, posten: [501], nummer: `DE-${umsatz}` });
    const client = clientZu({ einkaeufe: [gutschrift("G1"), gutschrift("G2")] });
    const gelesen = await client.einkaeufe(VON, BIS);
    expect(gelesen.map((e) => [e.umsatz, e.brutto])).toEqual([
      ["G1", 501],
      ["G2", 501],
    ]);
    expect((await client.rechnungsnummern(gelesen)).get("302-1/S1/gutschrift")).toEqual(["DE-G1", "DE-G2"]);
  });

  it("holt eine Rechnung als Report, wartet auf Amazon und meldet, wenn es keine gibt", async () => {
    const client = clientZu({ einkaeufe: [einkauf({ dauert: 1 }), einkauf({ sendung: "S2", pdfs: [] })] });
    const [erste, zweite] = await client.einkaeufe(VON, BIS);
    const report = await client.anfordern(erste!);
    expect(await client.reportStand(report)).toEqual({ stand: "laeuft" });
    const fertig = await client.reportStand(report);
    expect(fertig).toMatchObject({ stand: "fertig" });
    const dateien = await client.laden((fertig as { dokument: string }).dokument);
    expect(dateien.map((d) => d.name)).toEqual(["invoice-1.pdf"]);
    expect(await client.reportStand(await client.anfordern(zweite!))).toEqual({ stand: "leer" });
  });

  it("fragt noch einmal, wenn die Verbindung mitten in der Antwort abbricht: beim Anmelden, beim Abruf und bei der Datei", async () => {
    const amazon = testeinkauf({ einkaeufe: [einkauf()] });
    const anfragen: string[] = [];
    const holen = async (url: string, init: RequestInit) => {
      const anfrage = `${init.method} ${url}`;
      const erste = !anfragen.includes(anfrage);
      anfragen.push(anfrage);
      return erste ? new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("terminated")) })) : amazon(url, init);
    };
    const client = amazonBusinessClient(TESTZUGANG, { fetch: holen as unknown as typeof fetch, sleep: async () => {} });
    const [eine] = await client.einkaeufe(VON, BIS);
    const fertig = await client.reportStand(await client.anfordern(eine!));
    expect((await client.laden((fertig as { dokument: string }).dokument)).map((d) => d.name)).toEqual(["invoice-1.pdf"]);
    expect(anfragen).toHaveLength(2 * new Set(anfragen).size);
  });

  it("nennt einen falschen oder widerrufenen Zugang ohne Geheimnis", async () => {
    const falsch = { ...TESTZUGANG, clientSecret: "geheim-falsch" };
    for (const client of [clientZu({ einkaeufe: [] }, falsch), clientZu({ einkaeufe: [], gesperrt: true })]) {
      const fehler = await client.pruefen(BIS).catch((e: Error) => e);
      expect(fehler).toMatchObject({ status: 401 });
      expect((fehler as Error).message).toContain("Amazon lehnt den Zugang ab");
      expect((fehler as Error).message).not.toContain("geheim-falsch");
    }
  });
});

describe("Amazon Business: Rechnungsdateien", () => {
  it("nimmt PDFs aus ZIP, aus GZIP darum und als einzelne Datei, ohne den Rest", () => {
    const zip = zipSync({ "a/1.pdf": testPdf("1"), "a/2.pdf": testPdf("2"), "liste.csv": strToU8("x") });
    for (const bytes of [zip, gzipSync(zip)]) expect(amazonRechnungsdateien(bytes).map((d) => d.name)).toEqual(["1.pdf", "2.pdf"]);
    expect(amazonRechnungsdateien(testPdf("3"))).toHaveLength(1);
  });

  it("nennt den Grund aus dem JSON und nimmt nichts anderes als PDF", () => {
    const grund = strToU8(JSON.stringify({ errorCode: "CLIENT_ERROR", errorMessage: "Invalid marketplace" }));
    expect(() => amazonRechnungsdateien(gzipSync(zipSync({ "fehler.json": grund })))).toThrow("Invalid marketplace");
    expect(() => amazonRechnungsdateien(strToU8("<html>"))).toThrow("keine PDF-Rechnung");
  });

  it("lehnt eine Datei ab, die sich zu groß entpackt", () => {
    const bombe = zipSync({ "a.pdf": new Uint8Array(61 * 1024 * 1024) }, { level: 9 });
    expect(() => amazonRechnungsdateien(bombe)).toThrow("zu groß");
    expect(() => amazonRechnungsdateien(gzipSync(new Uint8Array(61 * 1024 * 1024)))).toThrow("zu groß");
  });
});
