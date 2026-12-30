import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Umstieg von einem anderen Lohnprogramm (umstieg.ts, vortraege.ts): Werte seit Jahresbeginn gehen in Bescheinigung und
 * Einmalzahlung ein, und die Monate davor gelten nicht mehr als offen.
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
  eintritt: "2024-02-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

/** Januar bis Oktober 2026 aus dem bisherigen Programm */
const WERTE = {
  arbeitslohn: 35_000_00,
  lohnsteuer: 4_100_00,
  rvArbeitgeber: 3_255_00,
  rvArbeitnehmer: 3_255_00,
  kvArbeitnehmer: 3_062_50,
  pvArbeitnehmer: 840_00,
  avArbeitnehmer: 455_00,
};
const SV = { svTage: 300, svKv: 35_000_00, svRvAv: 35_000_00 };

describe.skipIf(!testDatabaseUrl)("Umstieg beim Lohn (Postgres)", () => {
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
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company, openbuch_einstellungen,
      openbuch_krankenkassen cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, finanzamt)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh', '2471')`;
  });

  async function monat(month: number) {
    await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    const [p] = await sql`select p.* from payslips p where month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  const vortrag = (employeeId: string, mehr: object = {}, werte: object = {}) =>
    lohn.saveVortrag(actor, { employeeId, jahr: 2026, art: "system", bisMonat: 10, werte: { ...WERTE, ...SV, ...werte }, ...mehr });
  const bescheinigung = async () => (await lohn.lstbUebersicht(2026, "2027-01-10")).mitarbeiter[0]!;

  it("zeigt, für wen Werte fehlen, und merkt sich Beginn und abgehakte Schritte", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await lohn.saveEmployee(actor, null, { ...ANGESTELLTE, vorname: "Neu", steuerId: undefined, eintritt: "2026-11-01" });
    await lohn.saveUmstieg(actor, { ersterMonat: "2026-11", erledigt: ["abrechnungen"] });
    const vorher = await lohn.umstieg();
    expect(vorher).toMatchObject({ ersterMonat: "2026-11", jahr: 2026, bisMonat: 10, erledigt: ["abrechnungen"] });
    expect(vorher.personen.map((p) => p.status)).toEqual(["fehlt", "nicht-noetig"]);
    expect((await lohn.monatspruefung(2026, 11)).filter((p) => p.link === "/lohn/umstieg").map((p) => p.wer)).toEqual(["Lena Beispiel"]);

    await vortrag(id);
    expect((await lohn.umstieg()).personen[0]!.status).toBe("eingetragen");
    expect((await lohn.monatspruefung(2026, 11)).filter((p) => p.link === "/lohn/umstieg")).toEqual([]);

    await lohn.saveUmstieg(actor, { ersterMonat: "2027-01" });
    expect((await lohn.umstieg()).personen.map((p) => p.status)).toEqual(["nicht-noetig", "nicht-noetig"]);
  });

  it("führt den Vermerk über anderswo abgerechnete Monate mit und nimmt ihn beim Löschen zurück", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    const vermerke = async () => (await sql`select lohn_vermerke from employees where id = ${id}`)[0]!.lohn_vermerke;
    const vortragId = await vortrag(id);
    expect(await vermerke()).toEqual([{ von: "2024-02", bis: "2026-10", grund: "extern" }]);
    expect(await vortrag(id, { bisMonat: 11 }, { svTage: 330 })).toBe(vortragId);
    expect(await vermerke()).toEqual([{ von: "2024-02", bis: "2026-11", grund: "extern" }]);
    await lohn.loescheVortrag(actor, vortragId);
    expect(await vermerke()).toEqual([]);
  });

  it("lehnt Werte für Monate ab, die OpenBuch selbst abgerechnet hat oder die es nicht gibt", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await monat(9);
    await expect(vortrag(id)).rejects.toThrow("Für September 2026 gibt es hier schon eine Abrechnung");
    await expect(vortrag(id, { jahr: 2023 })).rejects.toThrow("Der Eintritt war erst 2024.");
    await expect(vortrag(id, { bisMonat: 8 })).rejects.toThrow("Mehr als 30 Sozialversicherungstage");
    await expect(vortrag(id, { bisMonat: null })).rejects.toThrow("Wähle den letzten Monat");
    await expect(vortrag(id, { bisMonat: 8 }, { svTage: 240, einmalig: 40_000_00 })).rejects.toThrow("nicht höher sein");
  });

  it("bescheinigt gemeinsam das ganze Jahr, getrennt nur die eigenen Monate, und verlangt nach einer Änderung die Korrektur", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await vortrag(id);
    const nov = await monat(11);
    await fest(nov.id);
    const dez = await monat(12);
    await fest(dez.id);

    const gemeinsam = await bescheinigung();
    expect(gemeinsam).toMatchObject({
      vortrag: { bisMonat: 10, bescheinigung: "gemeinsam" },
      ergebnis: {
        status: "bereit",
        werte: { von: "2026-01-01", bis: "2026-12-31", bruttoarbeitslohn: 42_000_00, lohnsteuer: 4_100_00 + nov.lohnsteuer + dez.lohnsteuer },
      },
    });

    await vortrag(id, { bescheinigung: "getrennt" });
    expect(await bescheinigung()).toMatchObject({
      vortrag: { bescheinigung: "getrennt" },
      ergebnis: { status: "bereit", werte: { von: "2026-11-01", bis: "2026-12-31", bruttoarbeitslohn: 7_000_00, lohnsteuer: nov.lohnsteuer + dez.lohnsteuer } },
    });

    await vortrag(id);
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: "2027-01-10", transferTicket: "et1" }, "2027-01-10");
    expect((await bescheinigung()).status).toBe("uebermittelt");
    await vortrag(id, {}, { lohnsteuer: 4_200_00 });
    expect(await bescheinigung()).toMatchObject({ status: "abweichend", naechste: "korrektur" });
  });

  it("rechnet eine Einmalzahlung mit den vorgetragenen Werten und fragt nach fehlenden", async () => {
    const id = await lohn.saveEmployee(actor, null, ANGESTELLTE);
    await vortrag(id, {}, { svKv: undefined });
    await fest((await monat(11)).id);
    const bonus = { employeeId: id, lohnart: "weihnachtsgeld", von: "2026-12", betrag: 2000_00 };
    await lohn.saveLohnangabe(actor, bonus);
    const { fehler } = await lohn.abrechnen(actor, { year: 2026, month: 12, zahltag: "2026-12-26" });
    expect(fehler[0]!.meldung).toContain("unter „Vorträge“");

    await vortrag(id);
    const dez = await monat(12);
    expect(dez.brutto).toBe(5500_00);
    expect(dez.lohnsteuer).toBeGreaterThan(400_00);
  });
});
