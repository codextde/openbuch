import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rechnungUndBeleg } from "./test-rechnung-und-beleg.ts";

vi.mock("../../today.ts", () => ({ today: () => "2026-07-15" }));

/* EÜR und GuV mit Vorjahr. Alle Daten sind erfunden: Rechnung im März, bezahlt im Mai 2026; Beleg im April, bezahlt im Juni */
describe.skipIf(!testDatabaseUrl)("EÜR und GuV mit Vorjahr (Postgres)", () => {
  let sql: postgres.Sql;
  let gewinn: typeof import("./gewinnrechnung.ts");
  let reports: typeof import("./reports.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    gewinn = await import("./gewinnrechnung.ts");
    reports = await import("./reports.ts");
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
  });

  const JAHR = { von: "2026-01-01", bis: "2026-12-31" };
  const FOLGEJAHR = { von: "2027-01-01", bis: "2027-12-31" };

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    it(`EÜR: das ganze Jahr trifft Zeile für Zeile die EÜR, daneben steht das Vorjahr (${kontenrahmen})`, async () => {
      await rechnungUndBeleg(sql, "einzelunternehmen", kontenrahmen, "ist");
      const b = await gewinn.gewinnrechnung(JAHR);
      const euer = await reports.euerForYear(2026);
      expect(b.zeilen.filter((z) => z.art === "zeile").map((z) => [z.key, z.betrag])).toEqual(
        [...euer.einnahmen, ...euer.ausgaben].map((l) => [l.key, l.amount]),
      );
      expect(b.zeilen.find((z) => z.key === "gewinn")).toMatchObject({ label: "Gewinn", betrag: euer.gewinn, vorjahr: 0 });
      const danach = await gewinn.gewinnrechnung(FOLGEJAHR);
      expect(danach.vergleich).toEqual(JAHR);
      expect(danach.zeilen.find((z) => z.key === "einnahmenSteuerpflichtig")).toMatchObject({
        betrag: 0,
        vorjahr: 100_000,
        abweichung: { betrag: -100_000, prozent: -10_000 },
      });
    });
  }

  it("EÜR: ein Monat zählt nur seine Zahlungen, eine Zeile öffnet sie", async () => {
    const { rechnungId, belegId } = await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const mai = { von: "2026-05-01", bis: "2026-05-31" };
    const { zeilen } = await gewinn.gewinnrechnung(mai);
    expect(zeilen.find((z) => z.key === "gewinn")!.betrag).toBe(119_000);
    expect(await gewinn.gewinnDetails(mai, "einnahmenSteuerpflichtig")).toMatchObject({
      gruppen: [{ betrag: 100_000, vorgaenge: [{ rechnungId, datum: "2026-05-04" }] }],
    });
    expect(await gewinn.gewinnDetails(JAHR, "ausgabe:software")).toMatchObject({ gruppen: [{ betrag: 20_000, vorgaenge: [{ belegId }] }] });
    expect(await gewinn.gewinnDetails(mai, "ausgabe:software")).toEqual({ gruppen: [] });
  });

  it("Betrag nur im Vorjahr: Die Zeile öffnet dessen Vorgänge, auch in der Datei", async () => {
    const { rechnungId } = await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const b = await gewinn.gewinnrechnung(FOLGEJAHR);
    const zeile = b.zeilen.find((z) => z.key === "einnahmenSteuerpflichtig")!;
    expect(await gewinn.gewinnZeile(b, zeile)).toMatchObject({ zeitraum: JAHR, details: { gruppen: [{ betrag: 100_000, vorgaenge: [{ rechnungId }] }] } });
    expect(await gewinn.gewinnZeile({ zeitraum: JAHR, vergleich: null }, { ...zeile, betrag: 100_000 })).toMatchObject({ zeitraum: JAHR });
    const datei = await gewinn.gewinnDatei(FOLGEJAHR, zeile.key, "csv", "2027-07-15");
    expect(datei?.filename).toContain("-2026-");
    expect(datei && "csv" in datei && datei.csv).toContain("Rechnung ");
  });

  it("GuV: Erträge und Aufwand nach § 275 HGB mit den Konten der Zeile", async () => {
    await rechnungUndBeleg(sql, "gmbh", "SKR04", "soll");
    const februar = { von: "2026-02-01", bis: "2026-02-28" };
    const b = await gewinn.gewinnrechnung(JAHR);
    expect(b.art).toBe("bilanz");
    const werte = Object.fromEntries(b.zeilen.map((z) => [z.key, z.betrag]));
    expect(werte).toMatchObject({ umsatzerloese: 100_000, sonstigeAufwendungen: 20_000, ergebnis: 80_000 });
    expect((await gewinn.gewinnrechnung(februar)).zeilen.at(-1)).toMatchObject({ label: "8. Jahresüberschuss", betrag: 100_000 });
    expect(await gewinn.gewinnDetails(JAHR, "umsatzerloese")).toMatchObject({ konten: [{ konto: "4400", betrag: 100_000 }], anlagen: [] });
  });

  it("Datei: ganze Rechnung und eine Zeile, eine unbekannte gibt es nicht", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const alles = await gewinn.gewinnDatei(JAHR, undefined, "csv", "2026-07-15");
    expect(alles).toMatchObject({ filename: "EÜR-2026-Testfirma.csv" });
    expect(alles && "csv" in alles && alles.csv).toContain("Umsatzsteuerpflichtige Betriebseinnahmen (netto)");
    const eine = await gewinn.gewinnDatei(JAHR, "ausgabe:software", "csv", "2026-07-15");
    expect(eine && "csv" in eine && eine.csv).toContain("Beleg Hafenwerft · B-1");
    expect((await gewinn.gewinnDatei(JAHR, "ausgabe:software", "pdf", "2026-07-15"))?.format).toBe("pdf");
    expect(await gewinn.gewinnDatei(JAHR, "ausgabe:reisen", "pdf", "2026-07-15")).toBeNull();
  });
});
