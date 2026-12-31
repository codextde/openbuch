import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Was die Beiträge auf Einmaliges aus den Monaten davor brauchen (jahresstand.ts): ein vollständiges Vorjahr für die
 * Märzklausel, die Tage unbezahlter Monate und die Zeiten ohne Lohn im Monat selbst.
 */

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
  monatsgehalt: 8000_00,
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

describe.skipIf(!testDatabaseUrl)("Einmalzahlung über Jahre und Fehlzeiten (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let meldungen: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    meldungen = await import("../sv-meldungen/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company, openbuch_einstellungen,
      openbuch_krankenkassen, openbuch_sv_anlaesse, openbuch_lohnangaben, openbuch_lohn_vortraege cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '80331', 'München', 'rechnung@example.com', '143/123/12345', 'BY', 'SKR04', 'soll', 'gmbh')`;
  });

  async function monat(year: number, month: number) {
    const { fehler } = await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select p.* from payslips p where year = ${year} and month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return { p: p!, fehler };
  }
  async function festgeschrieben(year: number, monate: number[]) {
    for (const m of monate) await lohn.festschreiben(actor, { id: (await monat(year, m)).p.id, gegengeprueft: true }, `${year}-12-29`);
  }
  const bis = (von: number, letzter: number) => Array.from({ length: letzter - von + 1 }, (_, i) => von + i);
  const ruhend = (id: string, von: string, letzter: string) =>
    sql`update employees set lohn_vermerke = ${JSON.stringify([{ von, bis: letzter, grund: "ruhend" }])}::jsonb where id = ${id}`;

  it("rechnet die Märzklausel mit dem vorgetragenen Vorjahr und nur, wenn dessen Werte vollständig sind", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const vortrag = { employeeId: id, jahr: 2026, art: "system" as const, bisMonat: 12 };
    await expect(lohn.saveVortrag(actor, { ...vortrag, werte: { arbeitslohn: 0, svTage: 360 } })).rejects.toThrow(
      "Für 2026 fehlen: das beitragspflichtige Entgelt in der Krankenversicherung, das beitragspflichtige Entgelt in der Rentenversicherung, der Zusatzbeitrag der Kasse im Dezember.",
    );
    const werte = { arbeitslohn: 0, svTage: 360, svKv: 69_750_00, svRvAv: 96_000_00, zusatzbeitrag: 290 };
    await lohn.saveVortrag(actor, { ...vortrag, werte });
    await festgeschrieben(2027, [1]);
    const bonus = { employeeId: id, lohnart: "praemie", von: "2027-02", betrag: 10_000_00 };
    // Vor der Prüfung gespeichert: leere Felder dürfen nicht als 0 zählen
    await sql`update openbuch_lohn_vortraege set werte = ${JSON.stringify({ arbeitslohn: 0, svTage: 360 })}::jsonb`;
    await lohn.saveLohnangabe(actor, bonus);
    expect((await monat(2027, 2)).fehler[0]!.meldung).toMatch(/Märzklausel.*Dafür fehlt der vollständige Stand des Vorjahres/);
    await sql`update openbuch_lohn_vortraege set werte = ${JSON.stringify(werte)}::jsonb`;
    const { p } = await monat(2027, 2);
    expect(p.sv.einmalig).toMatchObject({ vorjahr: 2026, kvPv: 0, rvAv: 5400_00 });
    expect([p.sv_arbeitnehmer, p.sv_arbeitgeber]).toEqual([2092_97, 2273_87]);
  });

  it("zählt einen unbezahlten Monat bei den Jahresgrenzen mit, wenn der Anlass eingetragen ist", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, monatsgehalt: 7000_00, eintritt: "2026-01-01" });
    await festgeschrieben(2026, bis(1, 5));
    await ruhend(id, "2026-06", "2026-06");
    await festgeschrieben(2026, bis(7, 10));
    const bonus = { employeeId: id, lohnart: "praemie", von: "2026-11", betrag: 10_000_00 };
    await lohn.saveLohnangabe(actor, bonus);
    expect((await monat(2026, 11)).fehler[0]!.meldung).toMatch(/fehlt, warum Juni 2026 ohne Lohn war/);
    const anlass = await meldungen.saveAnlass(actor, { employeeId: id, art: "unbezahlt", von: "2026-06-01", bis: "2026-06-30" });
    const { p } = await monat(2026, 11);
    expect(p.sv_arbeitnehmer).toBe(3028_44);

    // Krankengeld im selben Monat zählt nicht mit
    await meldungen.saveAnlass(actor, { id: anlass, employeeId: id, art: "leistung", von: "2026-06-01", bis: "2026-06-30" });
    expect((await monat(2026, 11)).p.sv_arbeitnehmer).toBe(2415_22);
  });

  it("nimmt in der Elternzeit den Zusatzbeitrag des letzten Monats mit Beiträgen (§ 23a Abs. 2 SGB IV): 24,50 € auf 2.000 € statt 31,00 €", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, monatsgehalt: 3500_00, zusatzbeitrag: 245, eintritt: "2026-05-01" });
    await lohn.saveVortrag(actor, { employeeId: id, jahr: 2026, art: "vorarbeitgeber", werte: { arbeitslohn: 0 } });
    await festgeschrieben(2026, [5, 6]);
    await meldungen.saveAnlass(actor, { employeeId: id, art: "elternzeit", von: "2026-07-01", bis: "2026-12-31" });
    await ruhend(id, "2026-07", "2026-07");
    const [kasse] = await lohn.listKassen();
    const tarif = { u1Tarife: [{ erstattung: 8000, satz: 160 }], u1Erstattung: 8000, u2: 44 };
    await lohn.saveKassensatz(actor, { kasseId: kasse!.id, gueltigAb: "2026-07-01", zusatzbeitrag: 310, ...tarif });
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "praemie", von: "2026-08", betrag: 2000_00 });
    const { p, fehler } = await monat(2026, 8);
    expect(fehler).toEqual([]);
    // 1,225 % von 2.000 €
    expect(p.sv).toMatchObject({ kvZusatz: { an: 24_50, ag: 24_50 } });
  }, 120_000);

  it("kürzt Lohn und Sozialversicherungstage ab dem Krankengeld und rechnet Entwürfe neu", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, monatsgehalt: 1500_00 });
    expect((await monat(2026, 6)).p).toMatchObject({ brutto: 1500_00, sv_tage: 30 });
    await meldungen.saveAnlass(actor, { employeeId: id, art: "leistung", von: "2026-06-16", bis: null });
    const { p } = await monat(2026, 6);
    expect(p).toMatchObject({ brutto: 750_00, sv_tage: 15, sv_arbeitnehmer: 135_80, sv_arbeitgeber: 181_67 });
    expect(p.hinweise.join(" ")).toContain("Lohn gibt es in diesem Monat nur für 01.06.2026 bis 15.06.2026: 15 Sozialversicherungstage");
    const [anlass] = await sql`select id from openbuch_sv_anlaesse`;
    await meldungen.loescheAnlass(actor, anlass!.id);
    expect((await monat(2026, 6)).p).toMatchObject({ brutto: 1500_00, sv_tage: 30 });
  });

  it("zeigt eine festgeschriebene Abrechnung als überholt, wenn danach ein Anlass dazukommt", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await festgeschrieben(2026, [6]);
    const ueberholt = async () => (await lohn.monatsuebersicht(2026, 6)).zeilen[0]!.payslips[0]!.ueberholt;
    expect(await ueberholt()).toBe(false);
    await meldungen.saveAnlass(actor, { employeeId: id, art: "leistung", von: "2026-06-16", bis: "2026-07-10" });
    expect(await ueberholt()).toBe(true);
  });
});
