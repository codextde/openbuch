import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Notiz auf der Entgeltabrechnung mit Postgres (docs/lohn-abrechnung.md) */

const TOM: EmployeeInput = {
  vorname: "Tom",
  nachname: "Werk",
  strasse: "Gasse 1",
  plz: "50667",
  ort: "Köln",
  geburtsdatum: "1985-04-12",
  steuerId: "47291830467",
  steuerklasse: 3,
  kinderfreibetraege: 1000,
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 3200_00,
  krankenversicherung: "gesetzlich",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "431143111",
  svNummer: "12120485m123",
  eintritt: "2024-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
};

describe.skipIf(!testDatabaseUrl)("Notiz auf der Entgeltabrechnung (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let dokument: typeof import("./abrechnung-pdf.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const HEUTE = "2026-10-28";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    dokument = await import("./abrechnung-pdf.ts");
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_lohnnotizen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '50667', 'Köln', 'rechnung@example.com', '215/5123/4567', 'NW', 'SKR03', 'soll', 'gmbh')`;
  });

  it("steht auf der Abrechnung ihres Monats und bleibt nach dem Festschreiben", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, TOM);
    for (const month of [9, 10]) await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-28` });
    const slip = async (monat: number) => (await lohn.monatsuebersicht(2026, monat)).zeilen[0]!.payslips[0]!;
    const notiz = async (monat: number) =>
      (await dokument.abrechnungDokument((await slip(monat)) as unknown as Parameters<typeof dokument.abrechnungDokument>[0], { entwurf: true, heute: HEUTE }))
        .notiz;
    const payslipId = (await slip(10)).id;
    await lohn.saveNotiz(actor, { payslipId, text: "Danke für  deinen\nEinsatz!" });
    expect([await notiz(9), await notiz(10)]).toEqual([null, "Danke für deinen Einsatz!"]);
    await lohn.saveNotiz(actor, { payslipId, text: "Schönen Urlaub!" });
    expect(await lohn.notizenDesMonats(2026, 10)).toEqual({ [employeeId]: "Schönen Urlaub!" });
    await expect(lohn.saveNotiz(actor, { payslipId, text: "x".repeat(251) })).rejects.toThrow(/höchstens 250 Zeichen/);
    await lohn.festschreiben(actor, { id: payslipId, gegengeprueft: true }, HEUTE);
    await expect(lohn.saveNotiz(actor, { payslipId, text: "" })).rejects.toThrow(/ist festgeschrieben/);
    expect(await notiz(10)).toBe("Schönen Urlaub!");
  });

  it("nimmt sie mit leerem Text heraus", async () => {
    await lohn.saveEmployee(actor, null, TOM);
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: HEUTE });
    const [p] = await sql<{ id: string }[]>`select id from payslips`;
    await lohn.saveNotiz(actor, { payslipId: p!.id, text: "Hallo" });
    await lohn.saveNotiz(actor, { payslipId: p!.id, text: "  " });
    expect(await lohn.notizenDesMonats(2026, 10)).toEqual({});
  });
});
