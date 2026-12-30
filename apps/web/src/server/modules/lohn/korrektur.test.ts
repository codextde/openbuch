import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Korrektur festgeschriebener Monate mit Postgres (korrektur.ts, korrektur-liste.ts): Vorschau ohne Spuren, neue Abrechnung im
 * alten Monat, Verrechnung mit dem nächsten Lohn, Liste der betroffenen Monate, Sperre nach § 41c Abs. 3 EStG.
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

describe.skipIf(!testDatabaseUrl)("Lohnkorrektur (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-06-30";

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
    )`truncate openbuch_lohn_korrekturen, openbuch_lohnangaben, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
  });

  const zeile = async (month: number, year = 2026) => {
    const [p] = await sql`select p.* from payslips p where month = ${month} and year = ${year}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  async function monat(month: number) {
    const r = await lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return zeile(month);
  }
  const fest = (id: string) => lohn.festschreiben(actor, { id, gegengeprueft: true }, heute);
  const stand = async () =>
    (
      await sql`select (select count(*) from payslips)::int as abrechnungen, (select count(*) from payslip_cancellations)::int as stornos,
      (select count(*) from journal_entries)::int as buchungen, (select count(*) from openbuch_lohnangaben)::int as bezuege`
    )[0];
  const lohnSaldo = async () =>
    (await sql`select coalesce(sum(credit - debit), 0)::int as saldo from journal_lines where account = '1740'`)[0]!.saldo as number;

  it("zeigt den Unterschied, ohne etwas zu hinterlassen", async () => {
    await lohn.saveEmployee(actor, null, PERSON);
    const maerz = await monat(3);
    await fest(maerz.id);
    const vorher = await stand();
    const neu = [{ lohnart: "zulage", betrag: 500_00 }];
    const v = await lohn.korrekturVorschau(actor, { id: maerz.id, neu }, heute);
    expect(v).toMatchObject({ fehler: null, verrechnenAb: "2026-04-01", gegenpruefen: true, differenz: { brutto: 500_00 } });
    expect(v.differenz!.auszahlung).toBeGreaterThan(0);
    expect(v.folgen.map((f) => f.titel.split(":")[0])).toEqual([
      "Lohnsteuer-Anmeldung März 2026",
      "Beitragsnachweis März 2026, Techniker Krankenkasse",
      "Beitragspflichtiges Entgelt",
    ]);
    expect(await stand()).toEqual(vorher);
    expect(await zeile(3)).toMatchObject({ id: maerz.id });
  });

  it("korrigiert den alten Monat und verrechnet den Unterschied mit dem nächsten Lohn", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const maerz = await monat(3);
    await fest(maerz.id);
    const april = await monat(4);
    const neu = [{ lohnart: "zulage", betrag: 500_00 }];
    const angaben = { id: maerz.id, neu, verrechnung: "naechster_lohn" as const, gegengeprueft: true, altBezahlt: true };
    await expect(lohn.korrigieren(actor, { ...angaben, grund: "" }, heute)).rejects.toThrow(/Grund/);
    const { id } = await lohn.korrigieren(actor, { ...angaben, grund: "Zulage vergessen" }, heute);

    const maerzNeu = await zeile(3);
    expect(maerzNeu).toMatchObject({ replaces_id: maerz.id, brutto: 4000_00 });
    expect(maerzNeu.locked_at).not.toBeNull();
    const [alt] = await sql`select * from payslips where id = ${maerz.id}`;
    expect(alt).toMatchObject({ brutto: 3500_00, auszahlung: maerz.auszahlung });

    // Der offene April bekommt die Zeile, ohne dass sich sein Brutto ändert
    const unterschied = maerzNeu.auszahlung - maerz.auszahlung;
    const aprilNeu = await zeile(4);
    expect(aprilNeu).toMatchObject({ id: april.id, brutto: april.brutto, auszahlung: april.auszahlung + unterschied });
    expect(aprilNeu.bestandteile.at(-1)).toMatchObject({ bezeichnung: "Korrektur aus März 2026", betrag: unterschied, korrektur: id });
    // Zu überweisen ist im März nichts mehr, im April alles
    expect((await lohn.lohnAuszahlungen(2026, 3)).map((a) => a.amount)).toEqual([0]);
    await fest(april.id);
    expect((await lohn.lohnAuszahlungen(2026, 4)).map((a) => a.amount)).toEqual([aprilNeu.auszahlung]);
    // Der alte März ist bezahlt: Offen bleibt genau, was der April auszahlt
    expect((await lohnSaldo()) - maerz.auszahlung).toBe(aprilNeu.auszahlung);
    expect(await lohn.korrekturen()).toMatchObject([{ monat: "März 2026", offen: 0, verrechnetIn: ["2026-04"], grund: "Zulage vergessen" }]);

    const mai = await monat(5);
    expect(mai.bestandteile.some((b: { korrektur?: string }) => b.korrektur)).toBe(false);
    await expect(sql`delete from openbuch_lohn_korrekturen`).rejects.toThrow(/nicht ändern oder löschen/);
    await expect(sql`update openbuch_lohn_korrekturen set grund = 'anders'`).rejects.toThrow(/nicht ändern oder löschen/);
    expect(await lohn.wegAendern(actor, { id, verrechnung: "getrennt" }).catch((e: Error) => e.message)).toContain("schon mit einem Lohn verrechnet");
    expect(employeeId).toBeTruthy();
  });

  it("nimmt einen wiederkehrenden Bezug nur aus dem korrigierten Monat und stellt getrennt nur den Unterschied zur Zahlung", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const zulage = await lohn.saveLohnangabe(actor, { employeeId, lohnart: "zulage", von: "2026-01", intervall: "monatlich", betrag: 200_00 });
    for (const m of [1, 2, 3]) await fest((await monat(m)).id);
    const februar = await zeile(2);
    const weg = { id: februar.id, entfernen: [zulage], grund: "Zulage galt nicht", gegengeprueft: true, altBezahlt: true };
    await lohn.korrigieren(actor, { ...weg, verrechnung: "getrennt" }, heute);
    expect((await zeile(2)).brutto).toBe(3500_00);
    expect((await monat(4)).brutto).toBe(3700_00);
    expect(await sql`select von::text, bis::text from openbuch_lohnangaben order by von`).toEqual([
      { von: "2026-01-01", bis: "2026-01-01" },
      { von: "2026-03-01", bis: null },
    ]);
    // Überzahlt: nichts zu überweisen
    expect((await lohn.lohnAuszahlungen(2026, 2)).map((a) => a.amount)).toEqual([0]);
    expect(await lohn.korrekturen()).toMatchObject([{ monat: "Februar 2026", zuZahlen: (await zeile(2)).auszahlung - februar.auszahlung }]);

    const maerz = await zeile(3);
    await lohn.korrigieren(
      actor,
      { id: maerz.id, neu: [{ lohnart: "praemie", betrag: 100_00 }], grund: "Prämie", verrechnung: "getrennt", gegengeprueft: true, altBezahlt: true },
      heute,
    );
    const [zahlung] = await lohn.lohnAuszahlungen(2026, 3);
    expect(zahlung!.amount).toBe((await zeile(3)).auszahlung - maerz.auszahlung);
  });

  it("listet Monate nach einer rückwirkenden Änderung und korrigiert sie zusammen", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    for (const m of [2, 3, 4]) await fest((await monat(m)).id);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);
    const werte = { steuerklasse: 3, faktor: 1000, kinderfreibetraege: 0, konfession: null };
    await lohn.elstamEintragen(actor, { employeeId, art: "abruf", datum: heute, gueltigAb: "2026-03", werte }, heute);
    const offen = await lohn.neuZuRechnen(heute);
    expect(offen.map((o) => [o.month, o.ursache, o.meldung])).toEqual([
      [3, "daten", null],
      [4, "daten", null],
    ]);
    expect(offen[0]!.differenz!.lohnsteuer).toBeLessThan(0);

    await lohn.belassen(actor, { ids: [offen[1]!.payslipId], grund: "Test" }, heute);
    expect((await lohn.neuZuRechnen(heute)).map((o) => o.month)).toEqual([3]);
    const r = await lohn.mehrereKorrigieren(
      actor,
      { ids: offen.map((o) => o.payslipId), grund: "Steuerklasse", verrechnung: "naechster_lohn", gegengeprueft: true },
      heute,
    );
    expect(r).toEqual({ korrigiert: 2, fehler: [] });
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);
    const mai = await monat(5);
    expect(mai.bestandteile.filter((b: { korrektur?: string }) => b.korrektur).map((b: { betrag: number }) => b.betrag)).toEqual(
      offen.map((o) => o.differenz!.auszahlung),
    );
  });

  it("rechnet nach einer geänderten Abwesenheit mit dem gekürzten Gehalt von vorher, nicht mit einem eingetragenen", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const unbezahlt = { employeeId, art: "unbezahlt", von: "2026-05-04" } as const;
    const { id } = await lohn.saveAbwesenheit(actor, { ...unbezahlt, bis: "2026-05-08" });
    const mai = await monat(5);
    expect(mai.brutto).toBe(2935_48);
    await fest(mai.id);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);
    await lohn.saveAbwesenheit(actor, { ...unbezahlt, id, bis: "2026-05-15" });
    expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 5, ursache: "fehlzeit", differenz: { brutto: 2145_16 - 2935_48 } }]);
    expect((await lohn.korrekturVorschau(actor, { id: mai.id }, heute)).neu).toMatchObject({ brutto: 2145_16 });
    await lohn.korrigieren(actor, { id: mai.id, grund: "länger frei", verrechnung: "naechster_lohn", gegengeprueft: true }, heute);
    expect(await lohn.neuZuRechnen(heute)).toEqual([]);
    await expect(sql`update openbuch_lohn_grundlagen set entgelt = 1`).rejects.toThrow();
  });

  it("korrigiert den Monat, in dem das Krankengeld begann, wenn das Ende der Krankheit feststeht", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    const krank = { employeeId, art: "krank", von: "2026-04-01" } as const;
    const { id } = await lohn.saveAbwesenheit(actor, krank);
    const mai = await monat(5);
    expect(mai).toMatchObject({ brutto: 1354_84, sv_tage: 12 });
    await fest(mai.id);
    await lohn.saveAbwesenheit(actor, { ...krank, id, bis: "2026-05-20" });
    expect((await lohn.korrekturVorschau(actor, { id: mai.id }, heute)).neu).toMatchObject({ brutto: 2596_77 });
    await lohn.korrigieren(actor, { id: mai.id, grund: "wieder gesund", verrechnung: "naechster_lohn", gegengeprueft: true }, heute);
    expect(await zeile(5)).toMatchObject({ brutto: 2596_77, sv_tage: 23 });
  });

  it("listet eine nachgetragene Abwesenheit, auch wenn die Sozialversicherungstage bleiben, und lässt ein eingetragenes Entgelt stehen", async () => {
    const employeeId = await lohn.saveEmployee(actor, null, PERSON);
    for (const m of [4, 5]) await fest((await monat(m)).id);
    await lohn.saveAbwesenheit(actor, { employeeId, art: "unbezahlt", von: "2026-05-18", bis: "2026-05-22" });
    expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 5, ursache: "fehlzeit", differenz: { brutto: 2935_48 - 3500_00 } }]);
    const april = await zeile(4);
    await lohn.korrigieren(actor, { id: april.id, entgelt: 2000_00, grund: "Vergleich", verrechnung: "naechster_lohn", gegengeprueft: true }, heute);
    // Das nur für April eingetragene Entgelt gilt auch in der nächsten Korrektur
    expect((await lohn.korrekturVorschau(actor, { id: (await zeile(4)).id }, heute)).neu).toMatchObject({ brutto: 2000_00 });
  });

  it("sperrt nach der Lohnsteuerbescheinigung auch einen anderen Bruttolohn ohne Lohnsteuer, nicht die Beiträge", async () => {
    const wenig = { ...PERSON, art: "beschaeftigt" as const, monatsgehalt: 1000_00 };
    const employeeId = await lohn.saveEmployee(actor, null, wenig);
    const maerz = await monat(3);
    expect(maerz.lohnsteuer).toBe(0);
    await fest(maerz.id);
    const mit = { id: maerz.id, neu: [{ lohnart: "zulage", betrag: 50_00 }] };
    expect((await lohn.korrekturVorschau(actor, mit, heute)).fehler).toBeNull();
    await sql`insert into lstb_submissions (employee_id, year, art, kind, angaben, datum, ok, code, message, request_xml, response_xml, server_response_xml)
      values (${employeeId}, 2026, 'neu', 'portal', '{}', ${heute}, true, 0, '', '', '', '')`;
    expect((await lohn.korrekturVorschau(actor, mit, heute)).fehler).toContain("nennt den Bruttolohn");
    await lohn.saveEmployee(actor, employeeId, { ...wenig, kinderlosenzuschlag: false, kinderUnter25: 1 }, { gueltigAb: "2026-03" });
    expect(await lohn.korrekturVorschau(actor, { id: maerz.id }, heute)).toMatchObject({ fehler: null, geaendert: true });
  });

  it("lässt die Lohnsteuer eines vergangenen Jahres, wie sie ist, reine Beitragskorrekturen gehen", async () => {
    await lohn.saveEmployee(actor, null, PERSON);
    const maerz = await monat(3);
    await fest(maerz.id);
    const im2027 = "2027-01-15";
    const mit = { id: maerz.id, neu: [{ lohnart: "zulage", betrag: 500_00 }] };
    expect((await lohn.korrekturVorschau(actor, mit, im2027)).fehler).toContain("§ 41c Abs. 3 EStG");
    await expect(lohn.korrigieren(actor, { ...mit, grund: "Prämie", verrechnung: "getrennt", gegengeprueft: true }, im2027)).rejects.toThrow(/§ 41c/);
    // Auslagen ändern weder Steuer noch Beiträge
    await lohn.korrigieren(
      actor,
      { id: maerz.id, neu: [{ lohnart: "auslagen", betrag: 50_00 }], grund: "Auslagen", verrechnung: "getrennt", gegengeprueft: true, altBezahlt: true },
      im2027,
    );
    expect(await lohn.lohnAuszahlungen(2026, 3)).toMatchObject([{ amount: 50_00 }]);
  });

  describe("vor dem Update festgeschrieben, ohne festgehaltene Grundlage", () => {
    /** Wie nach einem Update: Die Abrechnungen gibt es schon, ihre Grundlage nicht */
    const ohneGrundlage = () => leeren(sql)`truncate openbuch_lohn_grundlagen`;

    it("liest die Abwesenheiten von damals aus dem Protokoll und listet jede spätere Änderung", async () => {
      const employeeId = await lohn.saveEmployee(actor, null, PERSON);
      const unbezahlt = { employeeId, art: "unbezahlt", von: "2026-05-04", bis: "2026-05-08" } as const;
      const { id } = await lohn.saveAbwesenheit(actor, unbezahlt);
      for (const m of [4, 5]) await fest((await monat(m)).id);
      await ohneGrundlage();
      expect((await zeile(5)).brutto).toBe(2935_48);
      expect(await lohn.neuZuRechnen(heute)).toEqual([]);

      // Kürzer, ganz weg oder in einem anderen Monat dazu
      await lohn.saveAbwesenheit(actor, { ...unbezahlt, id, bis: "2026-05-15" });
      expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 5, ursache: "fehlzeit", differenz: { brutto: 2145_16 - 2935_48 } }]);
      await lohn.loescheAbwesenheit(actor, { id: id!, employeeId });
      expect(await lohn.neuZuRechnen(heute)).toMatchObject([{ month: 5, ursache: "fehlzeit", meldung: null, differenz: { brutto: 3500_00 - 2935_48 } }]);
      await lohn.saveAbwesenheit(actor, { ...unbezahlt, von: "2026-04-13", bis: "2026-04-17" });
      expect((await lohn.neuZuRechnen(heute)).map((n) => [n.month, n.ursache])).toEqual([
        [4, "fehlzeit"],
        [5, "fehlzeit"],
      ]);
      expect((await lohn.korrekturVorschau(actor, { id: (await zeile(5)).id }, heute)).neu).toMatchObject({ brutto: 3500_00 });
    });

    it("fragt, ob ein Entgelt eingetragen war, das zu keiner damaligen Abwesenheit passt", async () => {
      const employeeId = await lohn.saveEmployee(actor, null, PERSON);
      const { id } = await monat(5);
      await lohn.entwurfNeuBerechnen(actor, { id, entgelt: 3000_00 });
      await fest(id);
      await ohneGrundlage();
      expect(await lohn.neuZuRechnen(heute)).toEqual([]);
      await lohn.saveAbwesenheit(actor, { employeeId, art: "unbezahlt", von: "2026-05-04", bis: "2026-05-08" });

      const frage = "ob das Entgelt von 3.000,00";
      const gleich = { ursache: "fehlzeit", meldung: expect.stringContaining(frage), differenz: { brutto: 0 } };
      expect(await lohn.neuZuRechnen(heute)).toMatchObject([gleich]);
      const vorschau = await lohn.korrekturVorschau(actor, { id }, heute);
      expect(vorschau).toMatchObject({ entgeltUnklar: 3000_00, fehler: expect.stringContaining(frage) });
      const korrektur = { grund: "unbezahlt frei", verrechnung: "naechster_lohn", gegengeprueft: true } as const;
      await expect(lohn.korrigieren(actor, { id, ...korrektur }, heute)).rejects.toThrow(frage);
      expect(await lohn.mehrereKorrigieren(actor, { ids: [id], ...korrektur }, heute)).toMatchObject({ korrigiert: 0 });

      expect(await lohn.korrekturVorschau(actor, { id, entgelt: 3000_00 }, heute)).toMatchObject({ fehler: null, neu: { brutto: 3000_00 } });
      await lohn.korrigieren(actor, { id, entgelt: null, ...korrektur }, heute);
      expect(await zeile(5)).toMatchObject({ brutto: 2935_48 });
      expect(await lohn.neuZuRechnen(heute)).toEqual([]);
    });

    it("behält ein eingetragenes Entgelt, das so hoch ist wie das volle Gehalt, trotz Abwesenheit", async () => {
      const employeeId = await lohn.saveEmployee(actor, null, PERSON);
      await lohn.saveAbwesenheit(actor, { employeeId, art: "unbezahlt", von: "2026-05-04", bis: "2026-05-08" });
      const { id } = await monat(5);
      await fest(id);
      await lohn.korrigieren(actor, { id, entgelt: 3500_00, grund: "Voll gezahlt", verrechnung: "naechster_lohn", gegengeprueft: true }, heute);
      const mai = await zeile(5);
      expect(mai.brutto).toBe(3500_00);
      expect(await lohn.neuZuRechnen(heute)).toEqual([]);
      await ohneGrundlage();
      expect(await lohn.korrekturVorschau(actor, { id: mai.id }, heute)).toMatchObject({ entgeltUnklar: 3500_00 });
    });
  });
});
