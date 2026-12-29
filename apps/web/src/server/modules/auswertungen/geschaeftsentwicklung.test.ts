import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EntwicklungAnsicht } from "../../../lib/geschaeftsentwicklung.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rechnungUndBeleg } from "./test-rechnung-und-beleg.ts";

/** Kalendermonate mit einem Betrag: { 3: 100_000 } heißt nur März */
const monate = (werte: number[]) => Object.fromEntries(werte.flatMap((wert, i) => (wert === 0 ? [] : [[i + 1, wert]])));

describe.skipIf(!testDatabaseUrl)("Geschäftsentwicklung der Übersicht (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let storno: typeof import("../belege/cancellation.ts");
  let entwicklung: typeof import("./geschaeftsentwicklung.ts");
  let bwa: typeof import("./bwa.ts");
  const actor = "test-user";
  const HEUTE = "2026-07-15";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    storno = await import("../belege/cancellation.ts");
    entwicklung = await import("./geschaeftsentwicklung.ts");
    bwa = await import("./bwa.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
  });

  const zahlen = async (ansicht: EntwicklungAnsicht, versatz: 0 | 1 = 0) => {
    const { einnahmen, ausgaben } = await entwicklung.geschaeftsentwicklung(ansicht, versatz, HEUTE);
    return { ein: monate(einnahmen), aus: monate(ausgaben) };
  };

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    for (const versteuerung of ["ist", "soll"] as const) {
      it(`Einzelunternehmen: jede Ansicht zählt am richtigen Tag, netto oder brutto (${kontenrahmen}, ${versteuerung})`, async () => {
        await rechnungUndBeleg(sql, "einzelunternehmen", kontenrahmen, versteuerung);
        expect(await zahlen("bwa")).toEqual({ ein: { 5: 119_000 }, aus: { 6: 23_800 } });
        expect(await zahlen("zahlung-netto")).toEqual({ ein: { 5: 100_000 }, aus: { 6: 20_000 } });
        expect(await zahlen("beleg-netto")).toEqual({ ein: { 3: 100_000 }, aus: { 4: 20_000 } });
        expect(await zahlen("beleg-brutto")).toEqual({ ein: { 3: 119_000 }, aus: { 4: 23_800 } });
        expect(await zahlen("leistung-netto")).toEqual({ ein: { 2: 100_000 }, aus: { 4: 20_000 } });
        expect(await zahlen("leistung-brutto")).toEqual({ ein: { 2: 119_000 }, aus: { 4: 23_800 } });
        expect(await zahlen("beleg-netto", 1)).toEqual({ ein: {}, aus: {} });
      });
    }
  }

  it("GmbH: die Vorgabe zählt am Buchungstag ohne Umsatzsteuer und trifft das Ergebnis der BWA", async () => {
    await rechnungUndBeleg(sql, "gmbh", "SKR04", "soll");
    const { einnahmen, ausgaben, form, bis } = await entwicklung.geschaeftsentwicklung("bwa", 0, HEUTE);
    expect({ form, bis }).toEqual({ form: "form01", bis: HEUTE });
    const summe = (werte: number[]) => werte.reduce((s, wert) => s + wert, 0);
    expect([summe(einnahmen), summe(ausgaben)]).toEqual([100_000, 20_000]);
    const bericht = await bwa.bwaBericht({ von: "2026-01-01", bis: "2026-07-31" }, "keiner");
    expect(summe(einnahmen) - summe(ausgaben)).toBe(bericht.zeilen.find((z) => z.key === "vorlaeufigesErgebnis")!.betrag);
  });

  it("ein stornierter Beleg hebt sich im selben Monat auf", async () => {
    const { belegId } = await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const [zuordnung] = await sql<{ id: string }[]>`select id from allocations where document_id = ${belegId}`;
    await bank.reverseAllocation(actor, zuordnung!.id);
    await storno.cancelDocument(actor, belegId, { reason: "Falscher Beleg", allocationIds: [] }, HEUTE);
    const { aus } = await zahlen("beleg-netto");
    expect(Object.values(aus).reduce((s, wert) => s + wert, 0)).toBe(0);
  });
});
