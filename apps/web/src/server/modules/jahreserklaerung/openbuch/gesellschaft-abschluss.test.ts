import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { TEST_KONTEN, type Testgesellschaft, testgesellschaft } from "../../../test-gesellschaft.ts";

const heute = "2028-02-01";
const OHNE = { ergaenzungsergebnis: null, ergaenzungskapital: null, verrechenbar: null, haftungGenutzt: null, ausgeglichen: null };

/** Vom Gewinn mit Bilanz bis zu Gewerbesteuer, Jahresarchiv, Größenklasse und Hinterlegung */
describe.skipIf(!testDatabaseUrl)("Personengesellschaft: Steuern und Abschluss (Postgres)", () => {
  let sql: postgres.Sql;
  let g: Testgesellschaft;

  beforeAll(async () => {
    sql = await setupTestDb();
    g = await testgesellschaft(sql);
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await g.leere();
  });

  async function kg(kr: "SKR03" | "SKR04", rechtsform = "kg") {
    await g.firma(rechtsform, kr);
    await g.person(1, "Vera Vollhaft");
    await g.person(2, "Karla Kommanditistin", { einlage: 60_000_00, haftsumme: 60_000_00 });
    await g.person(3, "Kurt Kommanditist", { einlage: 40_000_00, haftsumme: 40_000_00 });
    await g.verteilung(2026, { 1: 0, 2: 40, 3: 60 });
    return TEST_KONTEN[kr];
  }
  const gewst = () => g.jahr.saveGbrGewerbesteuerAngaben(g.actor, 2026, { hebesatz: 400, verlustvortrag: 0, kuerzungen: 0, gewstBescheid: null } as never);

  it("das Jahresarchiv nimmt den Gewinn laut Bilanz, auch wenn noch nichts bezahlt ist", async () => {
    const k = await kg("SKR03");
    // Auf Ziel: laut EÜR 0, laut Bilanz 100.000
    await g.buche("2026-06-30", "1400", k.erloes, 100_000_00);
    const { exportYear } = await import("../../archiv/index.ts");
    const chunks: Uint8Array[] = [];
    for await (const chunk of exportYear(2026, new Date("2027-01-15T10:00:00Z"))) chunks.push(chunk);
    const csv = new TextDecoder().decode(unzipSync(Buffer.concat(chunks))["steuer/feststellung.csv"]);
    expect(csv).toMatch(/Karla Kommanditistin.*40\.?000,00/);
    expect(csv).toMatch(/Kurt Kommanditist.*60\.?000,00/);
  });

  it("die Gewerbesteuer rechnet mit den Ergänzungsbilanzen (§ 7 Satz 1 GewStG)", async () => {
    const k = await kg("SKR04");
    await g.buche("2026-06-30", k.bank, k.erloes, 100_000_00);
    await gewst();
    const ohne = await g.jahr.gbrGewerbesteuerJahr(2026, 100_000_00);
    // (100.000 − 24.500) × 3,5 % = 2.642,50 → 2.642
    expect(ohne?.steuer).toMatchObject({ messbetrag: 2_642_00, gewst: 10_568_00 });
    await g.jahr.steuerangabenSpeichern(g.actor, { ...OHNE, year: 2026, partnerNumber: 2, ergaenzungsergebnis: -25_000_00 });
    await g.jahr.steuerangabenSpeichern(g.actor, { ...OHNE, year: 2026, partnerNumber: 3, ergaenzungsergebnis: 5_000_00 });
    const mit = await g.jahr.gbrGewerbesteuerJahr(2026, 100_000_00);
    // (100.000 − 20.000 − 24.500) × 3,5 % = 1.942,50 → 1.942
    expect(mit?.steuer).toMatchObject({ gewinn: 100_000_00, ergaenzung: -20_000_00, messbetrag: 1_942_00, gewst: 7_768_00 });
    const { gewerbesteuerCsv } = await import("../../archiv/index.ts");
    const csv = new TextDecoder().decode((await gewerbesteuerCsv(2026)).bytes);
    expect(csv).toContain("Ergebnis der Ergänzungsbilanzen");
    expect(csv).toMatch(/Gewinn aus Gewerbebetrieb;80\.?000,00/);
  });

  it.each(["SKR03", "SKR04"] as const)("%s: eine Vergütung ohne Person lässt sich zuordnen und fehlt dann nicht mehr", async (kr) => {
    const k = await kg(kr);
    await g.buche("2026-06-30", k.bank, k.erloes, 50_000_00);
    const gehalt = await g.buche("2026-07-31", k.taetigkeit, k.bank, 12_000_00);
    const miete = await g.buche("2026-07-31", k.aufwand, k.bank, 300_00);
    const [hinweis] = await g.jahr.verguetungHinweise(2026);
    expect(hinweis).toMatchObject({ tone: "hinweis", text: expect.stringMatching(/12\.000,00.€ sind keinem Gesellschafter zugeordnet/) });
    expect(await g.jahr.gbrOhneZuordnung(2026)).toMatchObject([{ entryId: gehalt, einlagen: 0, entnahmen: 0, verguetungen: 12_000_00, partnerNumber: null }]);
    await expect(g.jahr.assignGbrPartner(g.actor, { entryId: miete, partnerNumber: 3 })).rejects.toThrow("Konto für Gesellschafter");
    await g.jahr.assignGbrPartner(g.actor, { entryId: gehalt, partnerNumber: 3 });
    expect(await g.jahr.verguetungHinweise(2026)).toEqual([]);
    const { rows, verguetungen } = await g.jahr.gesellschafterSteuern(2026);
    expect(verguetungen).toEqual([{ partnerNumber: 3, subkind: "taetigkeit", amount: 12_000_00 }]);
    expect(rows[2]?.sonderbetrieb.ergebnis).toBe(12_000_00);
  });

  it("fragt nach den Arbeitnehmern, wenn Bilanzsumme und Umsatz die Größenklasse offen lassen", async () => {
    const k = await kg("SKR03", "gmbh_co_kg");
    await g.buche("2026-01-05", k.bank, k.einlage, 100_000_00, 2);
    await g.buche("2026-06-30", k.bank, k.erloes, 1_000_000_00);
    await g.buche("2026-07-31", k.aufwand, k.bank, 900_000_00);
    expect(await g.jahr.groessenklasseStand(2026)).toMatchObject({ fragen: [2026], klasse: { mindestens: "kleinst", hoechstens: "klein" } });
    await g.jahr.arbeitnehmerSpeichern(g.actor, [{ year: 2026, arbeitnehmer: 12 }]);
    expect(await g.jahr.groessenklasseStand(2026)).toMatchObject({ jahr: { arbeitnehmer: 12 }, klasse: { mindestens: "klein", hoechstens: "klein" } });
    await g.jahr.arbeitnehmerSpeichern(g.actor, [{ year: 2026, arbeitnehmer: 10 }]);
    expect(await g.jahr.groessenklasseStand(2026)).toMatchObject({ fragen: [2026], klasse: { mindestens: "kleinst", hoechstens: "kleinst" } });
    // Andere Angaben desselben Jahres bleiben stehen
    await gewst();
    expect((await g.jahr.groessenklasseStand(2026))?.jahr.arbeitnehmer).toBe(10);
    expect((await g.jahr.gbrGewerbesteuerJahr(2026, 100_000_00))?.gespeichert).toBe(true);
    await g.jahr.arbeitnehmerSpeichern(g.actor, [{ year: 2026, arbeitnehmer: null }]);
    expect((await g.jahr.groessenklasseStand(2026))?.klasse).toMatchObject({ mindestens: "kleinst", hoechstens: "klein" });
  });

  it("vermerkt die Hinterlegung einer GmbH & Co. KG, nicht die einer OHG", async () => {
    const k = await kg("SKR04", "gmbh_co_kg");
    await g.buche("2026-06-30", k.bank, k.erloes, 1_000_00);
    await g.jahr.verteilungBuchen(g.actor, 2026, heute);
    const { closeYear } = await import("../../jahresabschluss/index.ts");
    await closeYear(g.actor, 2026, heute);
    await g.jahr.vermerkeAbschluss(g.actor, 2026, "hinterlegung", { datum: "2027-05-02" }, heute);
    expect((await g.jahr.hinterlegungStand(2026, heute))?.hinterlegt).toMatchObject({ datum: "2027-05-02" });
    await sql`update company set rechtsform = 'ohg'`;
    await expect(g.jahr.vermerkeAbschluss(g.actor, 2026, "hinterlegung", { datum: "2027-05-02" }, heute)).rejects.toThrow("hinterlegt diese Rechtsform");
  });
});
