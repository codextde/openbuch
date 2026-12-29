import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type BwaAnsichtSuche, bwaAnsichtWahl } from "../../../lib/bwa-ansichten.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rechnungUndBeleg } from "./test-rechnung-und-beleg.ts";

vi.mock("../../today.ts", () => ({ today: () => "2026-07-15" }));

/* Weitere Ansichten der BWA. Alle Daten sind erfunden: Rechnung im März für Februar, bezahlt im Mai; Beleg im April, bezahlt im Juni */
describe.skipIf(!testDatabaseUrl)("Ansichten der BWA (Postgres)", () => {
  let sql: postgres.Sql;
  let ansichten: typeof import("./bwa-ansichten.ts");
  let bwa: typeof import("./bwa.ts");
  let plan: typeof import("./plan-speicher.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    ansichten = await import("./bwa-ansichten.ts");
    bwa = await import("./bwa.ts");
    plan = await import("./plan-speicher.ts");
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate business_plan_values, business_plans, write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts,
      journal_lines, journal_entries, document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
  });

  const lade = async (suche: BwaAnsichtSuche) => {
    const b = await ansichten.bwaAnsicht(bwaAnsichtWahl({ jahr: 2026, ...suche }, { beginnMonat: 1 }, new Date("2026-07-15T10:00:00Z")));
    const zeile = (key: string) => [...b.zeilen, ...b.ust].find((z) => z.key === key)!.werte;
    return { ...b, zeile, titel: b.spalten.map((s) => s.titel) };
  };

  it("Jahresübersicht: Monate bis zum gewählten und ihre Summe treffen die BWA", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const b = await lade({ ansicht: "jahr", zeitraum: "m6" });
    expect(b.titel).toHaveLength(7);
    expect(b.zeile("erloese")).toEqual([0, 0, 0, 0, 100_000, 0, 100_000]);
    expect(b.zeile("summeKosten")).toEqual([0, 0, 0, 0, 0, 20_000, 20_000]);
    const bericht = await bwa.bwaBericht({ von: "2026-06-01", bis: "2026-06-30" }, "keiner");
    for (const z of bericht.zeilen) expect([z.key, b.zeile(z.key).at(-1)]).toEqual([z.key, z.kumuliert]);
  });

  it("Jahresübersicht in Quartalen, das laufende Jahr endet im laufenden Monat", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR04", "ist");
    expect((await lade({ ansicht: "jahr", zeitraum: "q2" })).zeile("erloese")).toEqual([0, 100_000, 100_000]);
    expect((await lade({ ansicht: "jahr", zeitraum: "jahr" })).titel).toHaveLength(8);
  });

  it("Rückschau: zwölf Monate bzw. vier Quartale über den Jahreswechsel", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const monate = await lade({ ansicht: "rueckschau", jahr: 2027, zeitraum: "m4" });
    expect(monate.titel).toHaveLength(13);
    expect(monate.spalten[0]!.zeitraum).toEqual({ von: "2026-05-01", bis: "2026-05-31" });
    expect([monate.zeile("erloese")[0], monate.zeile("summeKosten")[1], monate.zeile("erloese").at(-1)]).toEqual([100_000, 20_000, 100_000]);
    const quartale = await lade({ ansicht: "rueckschau", jahr: 2027, zeitraum: "q1" });
    expect(quartale.spalten.map((s) => s.zeitraum!.von)).toEqual(["2026-04-01", "2026-07-01", "2026-10-01", "2027-01-01", "2026-04-01"]);
    expect(quartale.zeile("erloese")).toEqual([100_000, 0, 0, 0, 100_000]);
  });

  it("Anteile an Erlösen und Kosten, im Zeitraum und kumuliert", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const b = await lade({ ansicht: "anteile", zeitraum: "m6" });
    expect(b.zeile("summeKosten")).toEqual([20_000, null, 10_000, 20_000, 2_000, 10_000]);
    expect(b.zeile("erloese")).toEqual([0, null, 0, 100_000, 10_000, 50_000]);
  });

  it("Plan und Ist: Differenz und Erfüllung im Zeitraum und kumuliert, ohne Plan ein Hinweis", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    expect((await lade({ ansicht: "plan", zeitraum: "m5" })).hindernis).toBe("ohnePlan");
    const zeile = (kostenart: "erloese" | "raum", betrag: number) => ({
      kostenart,
      herkunft: "vorjahr" as const,
      herkunftId: null,
      bezeichnung: "Plan",
      basis: null,
      betraege: Array<number>(12).fill(betrag),
      ausgenommen: null,
      steuersatz: null,
    });
    await plan.planAnlegen("test-user", 2026, {
      basis: { von: "2025-01-01", bis: "2025-12-31" },
      verteilung: "gleichmaessig",
      regler: 0,
      reglerJeKostenart: {},
      zeilen: [zeile("erloese", 40_000), zeile("raum", 5_000)],
    });
    const b = await lade({ ansicht: "plan", zeitraum: "m5" });
    expect(b.zeile("erloese")).toEqual([100_000, 40_000, 60_000, 25_000, 100_000, 200_000, -100_000, 5_000]);
    expect(b.zeile("raum")).toEqual([0, 5_000, -5_000, 0, 0, 25_000, -25_000, 0]);
    expect(b.zeile("ergebnis")).toEqual([100_000, 35_000, 65_000, 28_571, 100_000, 175_000, -75_000, 5_714]);
    expect(b.zeilen.some((z) => z.key === "umsatzsteuer")).toBe(false);
  });

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      it(`Leistung und Zahlung: die Überleitung endet beim Ergebnis der EÜR (${kontenrahmen}, ${versteuerung})`, async () => {
        await rechnungUndBeleg(sql, "einzelunternehmen", kontenrahmen, versteuerung);
        const februar = await lade({ ansicht: "leistung", zeitraum: "m2" });
        expect(["einLeistung", "einOffen", "einAndere", "einZahlung"].map((k) => februar.zeile(k)[0])).toEqual([100_000, -100_000, 0, 0]);
        const mai = await lade({ ansicht: "leistung", zeitraum: "m5" });
        expect(["einLeistung", "einOffen", "einAndere", "einZahlung"].map(mai.zeile)).toEqual([
          [0, 100_000],
          [0, 0],
          [100_000, 0],
          [100_000, 100_000],
        ]);
        expect(["ausLeistung", "ausOffen", "ausZahlung"].map((k) => mai.zeile(k)[1])).toEqual([20_000, -20_000, 0]);
        for (const zeitraum of ["m2", "m5", "m6"]) {
          const b = await lade({ ansicht: "leistung", zeitraum });
          const { zeilen } = await bwa.bwaBericht({ von: "2026-01-01", bis: `2026-0${zeitraum[1]}-28` }, "keiner");
          expect([zeitraum, b.zeile("einUebrig"), b.zeile("ausUebrig")]).toEqual([zeitraum, [0, 0], [0, 0]]);
          for (const key of ["ergebnis", "gewinnEuer"]) expect(b.zeile(key)[1]).toBe(zeilen.find((z) => z.key === key)!.betrag);
        }
        // Bei Soll fällig mit der Leistung im Februar, auch wenn die Rechnung erst im März kommt (§ 13 Abs. 1 Nr. 1 a UStG)
        const monat = await lade({ ansicht: "leistung", zeitraum: versteuerung === "ist" ? "m3" : "m2" });
        expect([monat.zeile("ustFaellig")[0], monat.zeile("ustNichtFaellig")[0]]).toEqual(versteuerung === "ist" ? [0, 19_000] : [19_000, 0]);
        expect([mai.zeile("ustFaellig")[0], mai.zeile("ustNichtFaellig")[0]]).toEqual(versteuerung === "ist" ? [19_000, 0] : [0, 0]);
      });
    }
  }

  it("GmbH: Form 01, ohne Überleitung zur Zahlung", async () => {
    await rechnungUndBeleg(sql, "gmbh", "SKR04", "soll");
    const b = await lade({ ansicht: "jahr", zeitraum: "m6" });
    expect(b.form).toBe("form01");
    expect(b.zeile("umsatzerloese").at(-1)).toBe(100_000);
    expect((await lade({ ansicht: "leistung", zeitraum: "m6" })).form).toBe("form01");
    const pdf = await ansichten.bwaAnsichtDatei(bwaAnsichtWahl({ jahr: 2026, zeitraum: "m6" }, { beginnMonat: 1 }), false, "pdf", "2026-07-15");
    expect(pdf?.filename).toMatch(/^BWA-Jahresübersicht-2026-06/);
  });
});
