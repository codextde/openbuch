import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Krankmeldungen und Bescheinigungen mit Postgres (krankmeldung.ts, bescheinigung-blaetter.ts): Aufgaben im Kalender,
 * Antworten der Krankenkasse, Werte aus den festgeschriebenen Abrechnungen. Alle Daten sind erfunden.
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
  eintritt: "2025-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
};

describe.skipIf(!testDatabaseUrl)("Krankmeldungen und Bescheinigungen (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  let lena: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_krankmeldungen, openbuch_sv_anlaesse, openbuch_abwesenheiten, openbuch_lohnangaben, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
    lena = await lohn.saveEmployee(actor, null, PERSON);
  });

  const festschreiben = async (month: number, heute: string) => {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    const [zeile] = await sql`select id from payslips where month = ${month} and locked_at is null`;
    await lohn.festschreiben(actor, { id: zeile!.id, gegengeprueft: true }, heute);
  };
  const krank = async (von: string, bis: string | null = null, extra: Partial<Parameters<typeof lohn.saveAbwesenheit>[1]> = {}) =>
    (await lohn.saveAbwesenheit(actor, { employeeId: lena, art: "krank", von, bis, ...extra })).id!;
  const aufgaben = async (heute: string) => (await lohn.teamKalender(2026, Number(heute.slice(5, 7)), heute)).aufgaben.map((a) => a.text);
  const wert = (abschnitte: { felder: { name: string; wert: string }[] }[], name: string) =>
    abschnitte.flatMap((a) => a.felder).find((f) => f.name === name)?.wert;

  it("erinnert ab dem geplanten Tag an die Abfrage, bis eine Antwort da ist", async () => {
    const id = await krank("2026-03-02");
    expect(await aufgaben("2026-03-06")).toEqual([]);
    expect(await aufgaben("2026-03-07")).toEqual(["Lena Beispiel: Krank seit 02.03.2026. Die Krankmeldung lässt sich jetzt abfragen."]);
    await lohn.saveKrankmeldung(actor, { abwesenheitId: id, antwort: "angefragt", am: "2026-03-07" }, "2026-03-07");
    expect(await aufgaben("2026-03-08")).toEqual([]);
    await lohn.saveKrankmeldung(actor, { abwesenheitId: id, antwort: "da", am: "2026-03-09", von: "2026-03-05", bis: "2026-03-13" }, "2026-03-09");
    expect((await lohn.krankheitSeite(id, "2026-03-10"))!.eau).toMatchObject({ stand: "da", unterschiede: [], offenAb: null });
    expect(await aufgaben("2026-03-16")).toEqual(["Lena Beispiel: Krank seit 02.03.2026. Ab 14.03.2026 fehlt die Folgebescheinigung."]);
    // Die nächste Abfrage fragt nach dem ersten offenen Tag
    expect(wert((await lohn.krankheitSeite(id, "2026-03-16"))!.blaetter.krankmeldung, "Arbeitsunfähig seit")).toBe("14.03.2026");
  });

  it("richtet sich nach dem Vertrag und nach privater Versicherung", async () => {
    await lohn.saveLohnbetrieb(actor, { attestAbTag: 1 });
    await krank("2026-03-02", "2026-03-02");
    expect(await aufgaben("2026-03-04")).toHaveLength(1);
    await sql`update openbuch_mitarbeiter_versionen set werte = jsonb_set(werte, '{krankenversicherung}', '"privat"')`;
    expect((await aufgaben("2026-03-04"))[0]).toContain("auf Papier");
  });

  it("prüft Antworten und löscht sie mit der Krankheit", async () => {
    const id = await krank("2026-03-02");
    await expect(lohn.saveKrankmeldung(actor, { abwesenheitId: id, antwort: "da", am: "2026-03-09" }, "2026-03-09")).rejects.toThrow("von wann bis wann");
    await expect(lohn.saveKrankmeldung(actor, { abwesenheitId: id, antwort: "angefragt", am: "2026-03-10" }, "2026-03-09")).rejects.toThrow("Zukunft");
    const urlaub = (await lohn.saveAbwesenheit(actor, { employeeId: lena, art: "urlaub", von: "2026-05-04", bis: "2026-05-08" })).id!;
    await expect(lohn.saveKrankmeldung(actor, { abwesenheitId: urlaub, antwort: "angefragt", am: "2026-03-09" }, "2026-03-09")).rejects.toThrow(
      "gibt es nicht",
    );
    expect(await lohn.krankheitSeite(urlaub, "2026-05-10")).toBeNull();
    await lohn.saveKrankmeldung(actor, { abwesenheitId: id, antwort: "fehlt", am: "2026-03-09", von: "2026-03-05" }, "2026-03-09");
    expect((await sql`select antwort, von::text from openbuch_krankmeldungen`).map((z) => ({ ...z }))).toEqual([{ antwort: "fehlt", von: null }]);
    await lohn.loescheAbwesenheit(actor, { id, employeeId: lena });
    expect(await sql`select 1 from openbuch_krankmeldungen`).toHaveLength(0);
  });

  it("fragt im Minijob bei der eigenen Krankenkasse der Person aus den Stammdaten", async () => {
    const { personAngabenSchema } = await import("./lohndaten.ts");
    const id = await lohn.saveEmployee(
      actor,
      null,
      { ...PERSON, vorname: "Mia", art: "minijob", monatsgehalt: 500_00, kinderlosenzuschlag: false },
      { angaben: personAngabenSchema.parse({ eigeneKasse: "BARMER", eigeneKasseBetriebsnummer: "42938966" }) },
    );
    const krankheit = (await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-03-02", bis: null })).id!;
    const { gemeinsam } = (await lohn.krankheitSeite(krankheit, "2026-03-10"))!;
    expect([wert(gemeinsam, "Krankenkasse"), wert(gemeinsam, "Betriebsnummer der Krankenkasse")]).toEqual(["BARMER", "42938966"]);
  });

  it("füllt die Verdienstbescheinigung aus den Abrechnungen vor der Krankheit", async () => {
    await festschreiben(1, "2026-02-01");
    await lohn.saveLohnangabe(actor, { employeeId: lena, lohnart: "praemie", intervall: "einmal", von: "2026-02", betrag: 1000_00 });
    await festschreiben(2, "2026-03-01");
    const frueher = await krank("2026-02-02", "2026-02-06");
    const id = await krank("2026-03-09", null, { folgtAuf: frueher });
    const s = (await lohn.krankheitSeite(id, "2026-03-20"))!;
    expect(s.frueher).toEqual([{ id: frueher, von: "2026-02-02", bis: "2026-02-06", tage: 5, dieselbe: true }]);
    // 42 Tage weniger die fünf von Februar
    expect(wert(s.blaetter.verdienst, "Lohn fortgezahlt bis")).toBe("14.04.2026");
    expect(s.blaetter.verdienst.map((a) => a.titel).slice(-2)).toEqual(["Februar 2026", "Januar 2026"]);
    const [februar] = await sql`select netto from payslips where month = 2`;
    const feb = s.blaetter.verdienst.at(-2)!;
    expect(wert([feb], "Brutto, laufend")).toBe("3500,00");
    expect(wert([feb], "Einmalzahlung")).toBe("1000,00");
    expect(wert([feb], "Netto")).toBe((Number(februar!.netto) / 100).toFixed(2).replace(".", ","));
    for (const blatt of ["krankmeldung", "vorerkrankungen", "verdienst"] as const) {
      const pdf = (await lohn.krankheitPdf(id, blatt, "2026-03-20"))!;
      expect(new TextDecoder().decode(pdf.pdf.subarray(0, 5))).toBe("%PDF-");
      expect(pdf.employeeId).toBe(lena);
    }
  });

  it("stellt die Arbeitsbescheinigung erst mit dem Austritt bereit", async () => {
    await festschreiben(1, "2026-02-01");
    expect((await lohn.arbeitsbescheinigungSeite(lena, "2026-02-10"))!.abschnitte).toBeNull();
    expect(await lohn.arbeitsbescheinigungPdf(lena, "2026-02-10")).toBeNull();
    await sql`update employees set austritt = '2026-01-31' where id = ${lena}`;
    const s = (await lohn.arbeitsbescheinigungSeite(lena, "2026-02-10"))!;
    expect(s.monate).toMatchObject([{ name: "Januar 2026", beitragspflichtig: 3500_00, einmalig: 0, svTage: 30, steuerklasse: 1 }]);
    expect(wert(s.abschnitte!, "Ende")).toBe("31.01.2026");
    expect(wert(s.abschnitte!, "Stunden in der Woche")).toBe("40,00");
    expect((await lohn.arbeitsbescheinigungPdf(lena, "2026-02-10"))!.filename).toMatch(/^Arbeitsbescheinigung-Lena-Beispiel/);
    expect(await lohn.arbeitsbescheinigungSeite(crypto.randomUUID(), "2026-02-10")).toBeNull();
  });

  it("nennt in der Arbeitsbescheinigung auch Anlässe, die im SV-Meldeportal eingetragen sind", async () => {
    const sv = await import("../sv-meldungen/index.ts");
    await krank("2026-01-12", "2026-02-27");
    await sv.saveAnlass(actor, { employeeId: lena, art: "elternzeit", von: "2026-04-01", bis: null });
    await sv.saveAnlass(actor, { employeeId: lena, art: "elternzeit", von: "2026-03-10", bis: "2026-03-12", arbeitet: true });
    await sql`update employees set austritt = '2026-04-30' where id = ${lena}`;
    const s = (await lohn.arbeitsbescheinigungSeite(lena, "2026-04-20"))!;
    expect(s.abschnitte!.find((a) => a.titel === "Zeiten ohne Lohn")!.felder.map((f) => [f.name, f.wert])).toEqual([
      ["Krank", "23.02.2026 bis 27.02.2026"],
      ["Elternzeit", "01.04.2026 bis 30.04.2026"],
    ]);
  });

  it("zeigt nach dem Austritt keine Lohnfortzahlung und kein Krankengeld mehr", async () => {
    const id = await krank("2026-01-12", null);
    await sql`update employees set austritt = '2026-01-31' where id = ${lena}`;
    // Die sechs Wochen reichten bis 22. Februar
    const s = (await lohn.arbeitsbescheinigungSeite(lena, "2026-01-28"))!;
    expect(s.abschnitte!.map((a) => a.titel)).not.toContain("Zeiten ohne Lohn");
    expect(wert((await lohn.krankheitSeite(id, "2026-01-28"))!.blaetter.verdienst, "Lohn fortgezahlt bis")).toBe("31.01.2026");
    expect((await lohn.teamKalender(2026, 1, "2026-01-28")).aufgaben.map((a) => a.text)).toContainEqual(expect.stringContaining("endet am 31.01.2026"));
    await sql`update employees set austritt = '2026-03-31' where id = ${lena}`;
    expect(wert((await lohn.arbeitsbescheinigungSeite(lena, "2026-01-28"))!.abschnitte!, "Krank")).toBe("23.02.2026 bis 31.03.2026");
  });
});
