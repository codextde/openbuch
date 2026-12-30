import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Bezüge und Abzüge bis zur Abrechnung (bezuege.ts, bezuege-speichern.ts): einmalig und wiederkehrend, Sperre
 * festgeschriebener Monate, Stundenlohn, Vorschuss über mehrere Monate, eigene Lohnarten, Zahlung nach dem Austritt.
 */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Bezüge (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-12-29";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_lohnarten, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
  });

  const zeile = async (month: number) => {
    const [p] = await sql`select p.* from payslips p where month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p;
  };
  async function monat(month: number) {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return (await zeile(month))!;
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  const angaben = (employeeId: string) =>
    sql`select lohnart, von::text, bis::text, betrag::int from openbuch_lohnangaben where employee_id = ${employeeId} order by von`;

  it("nimmt Wiederkehrendes in jeden Monat; festgeschriebene Monate behalten den alten Betrag", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const zulage = { employeeId, lohnart: "zulage", von: "2026-03", intervall: "monatlich" as const, betrag: 200_00 };
    const id = await lohn.saveLohnangabe(actor, zulage);
    expect((await monat(2)).brutto).toBe(3500_00);
    const maerz = await monat(3);
    expect(maerz.brutto).toBe(3700_00);
    const april = await monat(4);
    await fest(maerz.id);

    await expect(lohn.saveLohnangabe(actor, { ...zulage, lohnart: "praemie", intervall: "einmal" })).rejects.toThrow(/März 2026 ist festgeschrieben/);
    await lohn.saveLohnangabe(actor, { ...zulage, id, betrag: 300_00 });
    expect(await angaben(employeeId)).toEqual([
      { lohnart: "zulage", von: "2026-03-01", bis: "2026-03-01", betrag: 200_00 },
      { lohnart: "zulage", von: "2026-04-01", bis: null, betrag: 300_00 },
    ]);
    // Der offene Entwurf rechnet sofort neu
    expect(await zeile(4)).toMatchObject({ id: april.id, brutto: 3800_00 });

    await lohn.loescheLohnangabe(actor, { id, employeeId });
    expect(await angaben(employeeId)).toHaveLength(2);
    const [neu] = await sql`select id from openbuch_lohnangaben where von = '2026-04-01'`;
    await lohn.loescheLohnangabe(actor, { id: neu!.id, employeeId });
    expect((await zeile(4))!.brutto).toBe(3500_00);
  });

  it("rechnet Stundenlohn aus den Stunden des Monats mit Überstunden und Zuschlag", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 1, stundenlohn: 20_00, arbeitszeit: [800, 800, 800, 800, 800, 0, 0] });
    const stunden = { employeeId, von: "2026-05" };
    await lohn.saveLohnangabe(actor, { ...stunden, lohnart: "stunden", menge: 160_50 });
    await lohn.saveLohnangabe(actor, { ...stunden, lohnart: "ueberstunden", menge: 4_00 });
    await lohn.saveLohnangabe(actor, { ...stunden, lohnart: "ueberstundenzuschlag", menge: 4_00 });
    const mai = await monat(5);
    // 160,5 x 20 € + 4 x 20 € + 4 x 5 €
    expect(mai.brutto).toBe(3310_00);
    expect(mai.bestandteile[0]).toMatchObject({ menge: 160_50, satz: 20_00, betrag: 3210_00 });
  });

  it("verrechnet einen Vorschuss mit den nächsten Auszahlungen und bucht ihn", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const ohne = await monat(1);
    await fest(ohne.id);
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "vorschuss", von: "2026-02", betrag: 3000_00 });
    const februar = await monat(2);
    expect(februar.auszahlung).toBe(ohne.auszahlung + 3000_00);
    await fest(februar.id);
    expect(await lohn.offenerVorschuss((await import("../../db/index.ts")).db, employeeId, 2026, 3)).toBe(3000_00);

    const maerz = await monat(3);
    await fest(maerz.id);
    const april = await monat(4);
    await fest(april.id);
    const verrechnet = Math.min(3000_00, ohne.auszahlung);
    expect(maerz.auszahlung).toBe(ohne.auszahlung - verrechnet);
    expect(april.auszahlung).toBe(ohne.auszahlung - (3000_00 - verrechnet));
    const [konto] = await sql`select (sum(debit) - sum(credit))::int as saldo from journal_lines where account = '1530'`;
    expect(konto!.saldo).toBe(0);
  });

  it("behandelt eigene Lohnarten nach ihrer Grundlage und hält sie fest, sobald sie benutzt sind", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    await expect(lohn.saveLohnart(actor, { name: "Kinderbetreuung", basis: "frei" })).rejects.toThrow(/Vorschrift/);
    // Zuschläge nach § 3b EStG sind nur bis zu Grenzen frei, eine eigene Lohnart ließe alles frei
    const nacht = { name: "Nachtarbeit", basis: "frei" as const, grundlage: "Nachtarbeit" };
    await expect(lohn.saveLohnart(actor, { ...nacht, stundenProzent: 25 })).rejects.toThrow(/als feste Lohnarten/);
    await expect(lohn.saveLohnart(actor, { ...nacht, grundlage: "§ 3b EStG" })).rejects.toThrow(/als feste Lohnarten/);
    const art = { name: "Kinderbetreuung", basis: "frei" as const, grundlage: "§ 3 Nr. 33 EStG" };
    const id = await lohn.saveLohnart(actor, art);
    await expect(lohn.saveLohnart(actor, art)).rejects.toThrow(/gibt es schon/);
    const ohne = await monat(1);
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: id, von: "2026-01", betrag: 150_00 });
    const mit = (await zeile(1))!;
    expect(mit).toMatchObject({ lohnsteuer: ohne.lohnsteuer, auszahlung: ohne.auszahlung + 150_00 });
    await expect(lohn.saveLohnart(actor, { ...art, id, basis: "laufend" })).rejects.toThrow(/schon verwendet/);
    await lohn.saveLohnart(actor, { ...art, id, archiviert: true });
  });

  it("rechnet nach dem Austritt nur noch Einmaliges, mit Steuerklasse und ohne Sozialversicherungstage", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, { ...PERSON, austritt: "2026-02-28" });
    await fest((await monat(1)).id);
    await fest((await monat(2)).id);
    expect(await lohn.abrechnen(actor, { year: 2026, month: 4, zahltag: "2026-04-28" })).toMatchObject({ angelegt: 0 });
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "urlaubsabgeltung", von: "2026-04", betrag: 800_00 });
    const april = await monat(4);
    expect(april).toMatchObject({ brutto: 800_00, sv_tage: 0 });
    expect(april.sv.rv.an).toBe(74_40);
    await fest(april.id);
  });
});
