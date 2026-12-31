import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/* Lohn beenden oder umziehen mit Postgres (docs/lohn-ende.md) */

const MAX: EmployeeInput = {
  vorname: "Max",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1980-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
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
  svNummer: "12120480m123",
  eintritt: "2026-10-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const EVA: EmployeeInput = { ...MAX, vorname: "Eva", nachname: "Muster", steuerId: "86095742719", svNummer: "12120480m131" };

describe.skipIf(!testDatabaseUrl)("Lohn beenden oder umziehen (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let sv: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-11-20";

  beforeAll(async () => {
    sql = await setupTestDb();
    [lohn, sv] = await Promise.all([import("../lohn/index.ts"), import("./index.ts")]);
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_lohn_ende, openbuch_uv_tarifstellen, openbuch_sv_verzichte, sv_portal_filings, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  async function zwei() {
    return [await lohn.saveEmployee(actor, null, MAX), await lohn.saveEmployee(actor, null, EVA)] as const;
  }
  async function monat(month: number, zahltag: string) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag });
    const offen = await sql<{ id: string }[]>`select id from payslips where year = 2026 and month = ${month} and locked_at is null`;
    for (const { id } of offen) await lohn.festschreiben(actor, { id, gegengeprueft: true }, zahltag);
  }
  const gruende = async (m: number, jahr = 2026) =>
    (await sv.ausfuellliste(jahr, m, heute)).meldungen.filter((x) => x.art !== "sofortmeldung").map((x) => `${x.grund} ${x.titel}`);
  const anlaesse = () => sql<{ art: string; von: string; frei: boolean | null }[]>`
    select art, von::text, (angaben ->> 'freigestellt')::boolean as frei from openbuch_sv_anlaesse order by employee_id, von`;

  it("schließt den Betrieb erst, wenn jeder Austritt eingetragen ist, und meldet dann den vorzeitigen Lohnnachweis", async () => {
    const [max, eva] = await zwei();
    const ende = { art: "schliessung" as const, tag: "2026-10-31" };
    await expect(sv.saveEnde(actor, ende)).rejects.toThrow("spätestens zum 31.10.2026: Max Beispiel und Eva Muster.");
    await lohn.beendeBeschaeftigung(actor, { id: max, austritt: "2026-10-31" });
    await expect(sv.saveEnde(actor, ende)).rejects.toThrow("31.10.2026: Eva Muster.");
    await lohn.beendeBeschaeftigung(actor, { id: eva, austritt: "2026-10-31" });
    await monat(10, "2026-10-28");
    const id = await sv.saveEnde(actor, ende);
    await expect(sv.saveEnde(actor, ende)).rejects.toThrow("ist für 2026 schon eingetragen");
    const seite = await sv.unfallversicherungSeite(2026, heute);
    expect(JSON.stringify(seite)).toContain("UV05");
    const [eintrag] = (await sv.endeSeite(heute)).enden;
    const stand = Object.fromEntries(eintrag!.schritte.map((s) => [s.titel, s.erledigt]));
    expect(stand).toMatchObject({
      "Letzte Abrechnungen festschreiben": true,
      "Meldungen und Beitragsnachweise abgeben": false,
      "Lohnsteuer anmelden": false,
      "Betriebsnummer stilllegen": null,
    });
    await sv.loescheEnde(actor, id);
    expect(JSON.stringify(await sv.unfallversicherungSeite(2026, heute))).not.toContain("UV05");
  });

  it("beendet mehrere Beschäftigungen nur zusammen", async () => {
    const [max] = await zwei();
    await lohn.saveEmployee(actor, null, { ...EVA, vorname: "Neu", eintritt: "2026-12-01", steuerId: "65929970489", svNummer: "15150390M005" });
    const personen = (await sv.endeSeite(heute)).personen;
    expect(personen).toHaveLength(3);
    await expect(lohn.beendeBeschaeftigung(actor, ...personen.map((p) => ({ id: p.id, austritt: "2026-11-30" })))).rejects.toThrow("vor dem Eintritt");
    expect(await sql`select id from employees where austritt is not null`).toHaveLength(0);
    await lohn.beendeBeschaeftigung(actor, { id: max, austritt: "2026-11-30" });
    expect((await sv.endeSeite("2026-12-01")).personen).toHaveLength(2);
  });

  it("wechselt das Programm mit Abmeldung 36 und ohne weitere Meldungen, aber nicht über einen abgerechneten Monat", async () => {
    await zwei();
    await monat(10, "2026-10-28");
    await expect(sv.saveEnde(actor, { art: "programmwechsel", tag: "2026-10-15" })).rejects.toThrow("am Ersten eines Monats");
    await expect(sv.saveEnde(actor, { art: "programmwechsel", tag: "2026-10-01" })).rejects.toThrow("Oktober 2026 ist hier schon abgerechnet");
    const id = await sv.saveEnde(actor, { art: "programmwechsel", tag: "2026-11-01" });
    expect((await gruende(10)).filter((m) => m.startsWith("36"))).toHaveLength(2);
    expect(await gruende(11)).toEqual([]);
    expect((await sv.ausfuellliste(2026, 11, heute)).beitragsnachweise).toEqual([]);
    const [a] = await sql<{ id: string }[]>`select id from openbuch_sv_anlaesse limit 1`;
    await expect(sv.loescheAnlass(actor, a!.id)).rejects.toThrow("Lohn beenden oder umziehen");
    await sv.loescheEnde(actor, id);
    expect(await anlaesse()).toEqual([]);
    expect(await sql`select id from employees where lohn_vermerke::text <> '[]'`).toHaveLength(0);
  });

  it("trennt in der Insolvenz Weiterbeschäftigte und Freigestellte", async () => {
    const [, eva] = await zwei();
    await expect(sv.saveEnde(actor, { art: "insolvenz", tag: "2026-11-01", freigestellt: [{ employeeId: eva, ab: "2026-10-15" }] })).rejects.toThrow(
      "frühestens ab diesem Tag",
    );
    expect(await sql`select id from openbuch_lohn_ende`).toHaveLength(0);
    await sv.saveEnde(actor, { art: "insolvenz", tag: "2026-11-01", freigestellt: [{ employeeId: eva, ab: "2026-11-01" }] });
    expect((await anlaesse()).map((a) => a.frei).sort()).toEqual([null, true].sort());
    const oktober = await gruende(10);
    expect(oktober.filter((m) => m.startsWith("33"))[0]).toContain("Max Beispiel");
    expect(oktober.filter((m) => m.startsWith("71"))[0]).toContain("Eva Muster");
    expect(await gruende(11)).toEqual([expect.stringMatching(/^13 .*Max Beispiel/)]);
    expect((await sv.endeSeite(heute)).enden[0]!.freigestellt).toEqual([{ name: "Eva Muster", ab: "2026-11-01" }]);
  });
});
