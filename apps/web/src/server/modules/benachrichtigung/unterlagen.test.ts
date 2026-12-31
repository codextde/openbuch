import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/* Neues unter „Meine Unterlagen“: nur die eigene Person erfährt es, einmal, ohne Lohndaten, und nur bis sie es abschaltet (Postgres) */

const PERSON: EmployeeInput = {
  ...{ vorname: "Max", nachname: "Beispiel", strasse: "Lindenweg 1", plz: "28195", ort: "Bremen", geburtsdatum: "1980-04-12" },
  ...{ steuerId: "47291830467", steuerklasse: 1, konfession: null, art: "beschaeftigt", monatsgehalt: 4000_00, krankenversicherung: "gesetzlich" },
  ...{ zusatzbeitrag: 290, krankenkasse: "Muster BKK", krankenkasseBetriebsnummer: "10000001", kinderUnter25: 1, u1Satz: 160, u2Satz: 44 },
  ...{ taetigkeitsschluessel: "431143111", svNummer: "12120480M123", eintritt: "2024-01-01" },
};
const NEUES = ["Neues unter „Meine Unterlagen“", "Melde dich an, um es zu sehen und herunterzuladen.", "/meine-unterlagen"];

describe.skipIf(!testDatabaseUrl)("Meldungen zu den eigenen Unterlagen (Postgres)", () => {
  let sql: postgres.Sql;
  let b: typeof import("./index.ts");
  let lohn: typeof import("../lohn/index.ts");
  let max: string;

  const wer = (id: string) => betrachter({ id, role: "mitarbeiter", rechte: {}, unterlagen: true });
  const liste = async (id: string) => (await b.ladeBenachrichtigungen(wer(id))).map(({ titel, text, pfad }) => [titel, text, pfad]);
  const fertig = async (month: number) => {
    const zahltag = `2026-0${month}-25`;
    await lohn.abrechnen("max", { year: 2026, month, zahltag });
    for (const { id } of await sql<{ id: string }[]>`select id from payslips where locked_at is null`) {
      await lohn.festschreiben("chefin", { id, gegengeprueft: true }, zahltag);
    }
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.HABEN_SCHEDULER = "off";
    b = await import("./index.ts");
    lohn = await import("../lohn/index.ts");
  }, 600_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_benachrichtigungen, openbuch_benachrichtigung_wahl, openbuch_mitarbeiter_zugang, openbuch_rechte, openbuch_krankenkassen,
      lstb_submissions, journal_lines, journal_entries, payslip_cancellations, payslips, payroll_runs, sv_portal_filings, employees, "user", company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'ist', 'gmbh')`;
    for (const id of ["max", "mia", "lohn"]) await sql`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.de`}, 'mitarbeiter')`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('lohn', 'lohn', 'bearbeiten')`;
    max = await lohn.saveEmployee("chefin", null, PERSON);
    const mia = await lohn.saveEmployee("chefin", null, {
      ...PERSON,
      vorname: "Mia",
      steuerId: "57549285017",
      svNummer: "12120480W123",
      eintritt: "2026-02-01",
    });
    const lea = await lohn.saveEmployee("chefin", null, { ...PERSON, vorname: "Lea", steuerId: "65929970489", svNummer: "" });
    for (const [id, employee] of [
      ["max", max],
      ["mia", mia],
      ["lohn", lea],
    ] as const) {
      await sql`insert into openbuch_mitarbeiter_zugang (id, employee_id, angelegt_am) values (${id}, ${employee}, now() - interval '1 hour')`;
    }
  }, 600_000);

  it("meldet einmal je Lauf, nur der Person selbst und nicht, wer den Lohn bearbeitet; ohne Rechte gibt es weiter keine Aufgaben", async () => {
    await fertig(1);
    await b.meldeBetrieb();
    await b.meldeBetrieb();
    expect(await liste("max")).toEqual([NEUES]);
    expect(await liste("mia")).toEqual([]);
    expect(await liste("lohn")).toEqual([]);
    const [zeile] = await sql`select mail_offen, titel || text as alles from openbuch_benachrichtigungen where user_id = 'max'`;
    expect(zeile!.mail_offen).toBe(true);
    expect(zeile!.alles).not.toMatch(/\d|€|Januar|Beispiel/);
    expect((await b.personen()).map(({ id }) => id)).toEqual(["lohn"]);

    const sv = await import("../sv-meldungen/index.ts");
    await sv.vermerken("chefin", { gegenstand: `anmeldung:${max}:2024-01-01`, datum: "2026-02-02" }, "2026-02-02");
    await fertig(2);
    await b.meldeBetrieb();
    expect(await liste("max")).toEqual([NEUES, NEUES]);
    expect(await liste("mia")).toEqual([NEUES]);
  });

  it("schweigt, wenn die Person es abschaltet, der Zugriff endet oder etwas schon vor der Verbindung da war", async () => {
    await b.speichereWahl("max", { ...(await b.wahlFuerFormular("max")), wege: { unterlagen: { app: false, mail: false, push: false } } });
    await sql`update openbuch_mitarbeiter_zugang set bis = '2026-01-01' where id = 'mia'`;
    await fertig(2);
    await b.meldeBetrieb();
    expect(await sql`select user_id from openbuch_benachrichtigungen where art = 'unterlagen'`).toEqual([]);
    await b.speichereWahl("max", { ...(await b.wahlFuerFormular("max")), wege: {} });
    await sql`update openbuch_mitarbeiter_zugang set bis = null, angelegt_am = now()`;
    await b.meldeBetrieb();
    expect(await liste("max")).toEqual([]);
  });

  it("die Auswahl bietet es nur an, wer eigene Unterlagen hat", () => {
    expect(b.artenFuer(wer("max"))).toContain("unterlagen");
    expect(b.artenFuer(betrachter({ id: "chefin", role: "inhaber" }))).not.toContain("unterlagen");
    expect(b.artenFuer(betrachter({ id: "x", role: "mitarbeiter", rechte: { lohn: "bearbeiten" } }))).not.toContain("unterlagen");
  });
});
