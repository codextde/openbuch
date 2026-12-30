import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/index.ts";

/* An welche Kasse Beiträge gehen und welcher Unterschied aus Vormonaten dabei ist (liste.ts, abgaben.ts) */

const ANGESTELLTE: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "80331",
  ort: "München",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 5000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: false,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2024-02-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Beiträge je Einzugsstelle (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let sv: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../lohn/index.ts");
    sv = await import("./index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_sv_verzichte, sv_portal_filings, payslip_cancellations, payslips, payroll_runs, employees, journal_lines,
      journal_entries, company, openbuch_einstellungen, openbuch_krankenkassen cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '80331', 'München', 'rechnung@example.com', '143/123/12345', 'BY', 'SKR04', 'soll', 'gmbh')`;
  });

  async function entwurf(year: number, month: number) {
    await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql<{ id: string }[]>`select id from payslips where year = ${year} and month = ${month} and locked_at is null`;
    return p!.id;
  }
  const fest = async (id: string, heute: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  const nachweise = async (jahr: number, monat: number, heute: string) =>
    (await sv.ausfuellliste(jahr, monat, heute)).beitragsnachweise.map((b) => ({ ...b, kasse: b.einzugsstelle.name }));

  it("führt die Beiträge nach der Märzklausel an die Kasse vom Dezember ab, geschätzt und festgeschrieben", async () => {
    const heute = "2027-02-26";
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const barmer = { ...ANGESTELLTE, krankenkasse: "BARMER", krankenkasseBetriebsnummer: "42938966", zusatzbeitrag: 329 };
    await lohn.saveEmployee(actor, id, barmer, { gueltigAb: "2027-01" });
    await lohn.saveVortrag(actor, {
      employeeId: id,
      jahr: 2026,
      art: "system",
      bisMonat: 12,
      werte: { arbeitslohn: 0, svTage: 360, svKv: 60_000_00, svRvAv: 60_000_00, zusatzbeitrag: 290 },
    });
    await fest(await entwurf(2027, 1), heute);
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "praemie", von: "2027-02", betrag: 6000_00 });
    const erwartet = [
      { kasse: "BARMER", summe: 2242_50 },
      { kasse: "Techniker Krankenkasse", summe: 2547_00 },
    ];
    const jetzt = async () => (await nachweise(2027, 2, heute)).sort((a, b) => a.kasse.localeCompare(b.kasse));
    expect(await jetzt()).toMatchObject(erwartet);
    await fest(await entwurf(2027, 2), heute);
    const listen = await jetzt();
    expect(listen).toMatchObject(erwartet);
    expect(listen[1]!.hinweise.join(" ")).toMatch(/Märzklausel zum Dezember 2026/);
    const abgaben = (await sv.lohnAbgaben(2027, 2, heute)).filter((a) => a.art === "beitrag");
    expect(abgaben.map((a) => [a.empfaenger, a.betrag]).sort()).toEqual([
      ["BARMER", 2242_50],
      ["Techniker Krankenkasse", 2547_00],
    ]);
  });

  it("hält den Unterschied aus Vormonaten zurück, solange einer davon nicht festgeschrieben ist", async () => {
    const heute = "2026-10-20";
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, eintritt: "2026-08-01" });
    const gegenstand = (monat: string) => `beitragsnachweis:2026-${monat}:15027365`;
    await sv.vermerken(actor, { gegenstand: gegenstand("08"), datum: "2026-08-20" }, heute);
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "zulage", von: "2026-08", betrag: 200_00 });
    const august = await entwurf(2026, 8);
    await fest(august, heute);
    await fest(await entwurf(2026, 9), heute);
    const nachweis = async (monat: number) => (await nachweise(2026, monat, heute))[0]!;
    expect((await nachweis(9)).unterschied).toBeGreaterThan(0);
    await sv.vermerken(actor, { gegenstand: gegenstand("09"), datum: "2026-09-22" }, heute);
    expect((await nachweis(10)).unterschied).toBe(0);

    await lohn.stornieren(actor, { id: august, grund: "Zulage prüfen" }, heute);
    const oktober = await nachweis(10);
    expect(oktober.unterschied).toBe(0);
    expect(oktober.hinweise.join(" ")).toContain(
      "Der Unterschied aus den Vormonaten fehlt noch: August 2026 ist abgegeben, aber nicht für alle festgeschrieben.",
    );
    await fest(await entwurf(2026, 8), heute);
    expect((await nachweis(10)).hinweise.join(" ")).not.toContain("Unterschied aus den Vormonaten");
  });
});
