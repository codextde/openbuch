import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Lohnsteuer-Anmeldung mit pauschaler Lohnsteuer: abgegeben in Mein ELSTER, hier vermerkt (anmeldung-vermerk.ts) */

describe.skipIf(!testDatabaseUrl)("Lohnsteuer-Anmeldung in Mein ELSTER (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const oktober = { year: 2026, zeitraum: 10 };
  const danach = "2026-11-05";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    await leeren(
      sql,
    )`truncate lsta_submissions, lsta_turnus, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'SKR03', 'soll', 'gmbh')`;
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  const vermerke = (heute = danach, datum = heute) => lohn.vermerkeLsta(actor, { zeitraum: oktober, datum, transferTicket: "et9k3m2x7q4w8z1a" }, heute);
  const stand = () => lohn.lstaOverview(oktober, danach);

  it("schließt die Frist mit dem Vermerk und verlangt nach einer Änderung die Berichtigung", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, {
      vorname: "Mia",
      nachname: "Beispiel",
      strasse: "Lindenweg 1",
      plz: "93047",
      ort: "Regensburg",
      geburtsdatum: "1990-04-12",
      steuerId: "47291830467",
      steuerklasse: 1,
      art: "minijob",
      monatsgehalt: 500_00,
      krankenkasse: "Techniker Krankenkasse",
      eintritt: "2026-10-01",
      iban: "DE89 3704 0044 0532 0130 00",
    });
    await lohn.saveLohnangabe(actor, { employeeId, lohnart: "erholungsbeihilfe", von: "2026-10", betrag: 156_00 });
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    const [p] = await sql<{ id: string }[]>`select id from payslips`;
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, "2026-10-28");

    const liste = await lohn.lstaAusfuelllisteFuer(oktober, danach);
    expect(liste.felder.filter((f) => ["Kz41", "Kz48", "Kz49", "Kz83"].includes(f.kennung)).map((f) => [f.kennung, f.eingabe])).toEqual([
      ["Kz41", "39,00"],
      ["Kz48", "39,00"],
      ["Kz49", "2,14"],
      ["Kz83", "41,14"],
    ]);
    const offen = async () => (await fristen.listFristen(danach)).find((f) => f.art === "lsta")?.status;
    expect(await offen()).toBe("offen");
    await expect(vermerke("2026-10-29")).rejects.toThrow("läuft noch");
    await expect(vermerke(danach, "2026-11-06")).rejects.toThrow("Zukunft");

    await vermerke();
    expect(await stand()).toMatchObject({ sent: true, abweichend: false, naechste: null });
    expect(await offen()).toBe("erledigt");
    expect(await lohn.lstaZahlbetraege()).toMatchObject([{ key: "2026-10", betrag: 41_14 }]);
    expect(await lohn.lstaSubmissions(oktober)).toMatchObject([{ kind: "vermerk", ok: true, message: "In Mein ELSTER abgegeben am 05.11.2026" }]);
    await expect(vermerke()).rejects.toThrow("schon abgegeben");
    await expect(sql`delete from lsta_submissions`).rejects.toThrow();

    await lohn.stornieren(actor, { id: p!.id, grund: "Beihilfe doppelt" }, danach);
    expect(await stand()).toMatchObject({ abweichend: true, naechste: { berichtigt: true } });
    await vermerke();
    expect((await lohn.lstaSubmissions(oktober))[0]).toMatchObject({ kind: "vermerk", berichtigt: true });
  });
});
