import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Einmalzahlung im Entwurf bis zur Buchung (einmalzahlung.ts): Der Stand des Jahres kommt aus den festgeschriebenen Monaten,
 * ohne sie wird nicht gerechnet. Die Rechnung selbst prüft einmalzahlung.test.ts in @haben/core.
 */

const ANGESTELLTE: EmployeeInput = {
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
  eintritt: "2026-08-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

describe.skipIf(!testDatabaseUrl)("Einmalzahlung (Postgres)", () => {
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
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  async function monat(month: number) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select p.* from payslips p where month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  const bonus = { bezeichnung: "Weihnachtsgeld", betrag: 2000_00 };

  it("rechnet nur mit allen Monaten davor und dem Lohn früherer Arbeitgeber, bucht sie und nimmt sie nach einem Storno mit", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const august = await monat(8);
    await fest(august.id);
    const { id: oktober } = await monat(10);
    await expect(lohn.entwurfNeuBerechnen(actor, { id: oktober, einmalzahlung: bonus })).rejects.toThrow(
      /fehlen festgeschriebene Abrechnungen: September 2026\./,
    );
    const september = await monat(9);
    await fest(september.id);
    await expect(lohn.entwurfNeuBerechnen(actor, { id: oktober, einmalzahlung: bonus })).rejects.toThrow(/Arbeitslohn früherer Arbeitgeber/);

    await lohn.entwurfNeuBerechnen(actor, { id: oktober, einmalzahlung: { ...bonus, vorarbeitgeber: 20_000_00 } });
    const p = await monat(10);
    expect(p.brutto).toBe(5500_00);
    expect(p.bestandteile[1]).toMatchObject({ bezeichnung: "Weihnachtsgeld", laufend: false, vorarbeitgeber: 20_000_00 });
    expect(p.lohnsteuer - p.bestandteile[1].steuern.lohnsteuer).toBe(august.lohnsteuer);
    // Rentenversicherung 9,3 % aus beiden, Umlagen nur aus dem laufenden Entgelt
    expect(p.sv.rv.an).toBe(511_50);
    expect(p.sv.umlagen).toMatchObject({ u1: august.sv.umlagen.u1, u2: august.sv.umlagen.u2 });

    await fest(oktober);
    expect(
      await sql`select sum(credit)::int as haben from journal_lines l join journal_entries e on e.id = l.entry_id
      where account = '3720' and source_id = ${oktober}`,
    ).toEqual([{ haben: p.auszahlung }]);
    expect((await lohn.monatsuebersicht(2026, 10)).zeilen[0]!.payslips[0]!.ueberholt).toBe(false);
    const { konto } = (await lohn.lohnkontoDesJahres(id, 2026))!;
    expect(konto.zeilen.at(-1)).toMatchObject({ monat: 10, einmalig: { bezeichnung: "Weihnachtsgeld", betrag: 2000_00 } });

    expect(await lohn.stornieren(actor, { id: oktober }, heute)).toMatchObject({ meldung: null });
    const neu = await monat(10);
    expect(neu.id).not.toBe(oktober);
    expect(neu.bestandteile).toEqual(p.bestandteile);
    // Ändert sich davor ein Monat, stimmt der Entwurf nicht mehr
    await lohn.stornieren(actor, { id: september.id }, heute);
    await expect(fest(neu.id)).rejects.toThrow(/fehlen festgeschriebene Abrechnungen: September 2026/);
    await fest((await monat(9)).id);
    await fest(neu.id);
    // Ein Storno geht auch, wenn sich die Einmalzahlung danach nicht mehr rechnen lässt
    const [neuerSeptember] =
      await sql`select p.id from payslips p where month = 9 and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    await lohn.stornieren(actor, { id: neuerSeptember!.id }, heute);
    expect(await lohn.stornieren(actor, { id: neu.id }, heute)).toMatchObject({ entwurf: null, meldung: expect.stringContaining("September 2026") });
  });
});
