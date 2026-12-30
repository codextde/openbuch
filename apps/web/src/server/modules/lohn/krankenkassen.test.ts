import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Krankenkassen mit Postgres: Sätze mit Beginn für alle Versicherten, U1-Tarif je Jahr, Anlage aus dem Mitarbeiter (docs/lohn-krankenkassen.md) */

const ANNA: EmployeeInput = {
  vorname: "Anna",
  nachname: "Beispiel",
  geburtsdatum: "1990-04-12",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  krankenkasse: "Musterkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 245,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
};

describe.skipIf(!testDatabaseUrl)("Krankenkassen (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 60_000);
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_krankenkassen, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines,
      journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });
  afterAll(async () => {
    await sql.end();
  });

  const imMonat = async (id: string, year: number, month: number) => {
    const { db } = await import("../../db/index.ts");
    const [zeile] = await db.select().from((await import("../../db/schema.ts")).employees);
    return (await lohn.ladeLohndaten(db, [id])).imMonat(zeile!, year, month);
  };

  it("entsteht mit dem ersten Versicherten und gibt neue Sätze ab ihrem Monat an alle weiter", async () => {
    const id = await lohn.saveEmployee(actor, null, ANNA);
    const [kasse] = await lohn.listKassen();
    expect(kasse).toMatchObject({ name: "Musterkasse", betriebsnummer: "15027365", zahlungsart: "ueberweisung" });
    expect(kasse!.saetze).toMatchObject([{ gueltigAb: "2026-01-01", zusatzbeitrag: 245, u1Erstattung: 8000, u2: 44 }]);
    await lohn.saveKassensatz(actor, {
      kasseId: kasse!.id,
      gueltigAb: "2027-01-01",
      zusatzbeitrag: 269,
      u1Tarife: [
        { erstattung: 5000, satz: 190 },
        { erstattung: 7000, satz: 270 },
      ],
      u1Erstattung: 7000,
      u2: 49,
    });
    expect(await imMonat(id, 2026, 12)).toMatchObject({ zusatzbeitrag: 245, u1Satz: 160, u2Satz: 44 });
    expect(await imMonat(id, 2027, 1)).toMatchObject({ zusatzbeitrag: 269, u1Satz: 270, u2Satz: 49 });
    // Speichern des Formulars mit den Sätzen der Kasse ist keine Änderung der Lohndaten
    await lohn.saveEmployee(actor, id, { ...ANNA, zusatzbeitrag: 269, u1Satz: 270, u2Satz: 49 }, { gueltigAb: "2027-01" });
    expect(await sql`select gueltig_ab from openbuch_mitarbeiter_versionen`).toHaveLength(1);
    const audit = await sql`select action from audit_log where table_name = 'openbuch_krankenkassen_saetze' and new_value ->> 'kasse_id' = ${kasse!.id}`;
    expect(audit).toHaveLength(2);
  });

  it("nimmt bei einer hinterlegten Kasse deren Sätze, nicht die aus dem Formular", async () => {
    const kasseId = await lohn.saveKasse(actor, { id: null, name: "Musterkasse", betriebsnummer: "15027365" });
    await lohn.saveKassensatz(actor, {
      kasseId,
      gueltigAb: "2026-01-01",
      zusatzbeitrag: 312,
      u1Tarife: [{ erstattung: 6000, satz: 210 }],
      u1Erstattung: 6000,
      u2: 33,
    });
    const id = await lohn.saveEmployee(actor, null, ANNA);
    expect(await imMonat(id, 2026, 5)).toMatchObject({ zusatzbeitrag: 312, u1Satz: 210, u2Satz: 33 });
    await expect(lohn.loescheKasse(actor, kasseId)).rejects.toThrow("steht in den Lohndaten");
  });

  it("meldet festgeschriebene Monate, wenn sich ihr Satz rückwirkend ändert", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...ANNA, strasse: "Weg 1", plz: "50667", ort: "Köln", steuerId: "47291830467" });
    await lohn.abrechnen(actor, { year: 2026, month: 11, zahltag: "2026-11-30" });
    const [p] = await sql<{ id: string }[]>`select id from payslips where employee_id = ${id}`;
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, "2026-11-30");
    const ueberholt = async () => (await lohn.monatsuebersicht(2026, 11)).zeilen[0]!.payslips[0]!.ueberholt;
    expect(await ueberholt()).toBe(false);
    const [kasse] = await lohn.listKassen();
    await lohn.saveKassensatz(actor, {
      kasseId: kasse!.id,
      gueltigAb: "2026-11-01",
      zusatzbeitrag: 299,
      u1Tarife: [{ erstattung: 8000, satz: 160 }],
      u1Erstattung: 8000,
      u2: 44,
    });
    expect(await ueberholt()).toBe(true);
  });

  it("wählt den U1-Tarif für das ganze Jahr und lässt U1 ohne Teilnahme weg", async () => {
    const id = await lohn.saveEmployee(actor, null, ANNA);
    const [kasse] = await lohn.listKassen();
    const tarife = [
      { erstattung: 5000, satz: 130 },
      { erstattung: 8000, satz: 160 },
    ];
    const satz = { kasseId: kasse!.id, zusatzbeitrag: 245, u1Tarife: tarife, u2: 44 };
    await lohn.saveKassensatz(actor, { ...satz, gueltigAb: "2026-01-01", u1Erstattung: 8000 });
    await lohn.saveKassensatz(actor, { ...satz, gueltigAb: "2026-07-01", u1Erstattung: 5000 });
    expect(await imMonat(id, 2026, 2)).toMatchObject({ u1Satz: 130 });
    await expect(lohn.saveKassensatz(actor, { ...satz, gueltigAb: "2026-01-01", u1Erstattung: 7000 })).rejects.toThrow();
    await lohn.saveU1Teilnahme(actor, { jahr: 2027, teilnahme: false });
    expect(await imMonat(id, 2026, 12)).toMatchObject({ u1Satz: 130 });
    expect(await imMonat(id, 2027, 1)).toMatchObject({ u1Satz: null, u2Satz: 44 });
    expect(await imMonat(id, 2028, 1)).toMatchObject({ u1Satz: null });
  });
});
