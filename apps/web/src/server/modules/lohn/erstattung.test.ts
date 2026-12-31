import { schutzfrist } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * Erstattung nach dem AAG und Zuschuss zum Mutterschaftsgeld mit Postgres (erstattung.ts, erstattung-antrag.ts, mutterschaft.ts):
 * Betrag aus der festgeschriebenen Abrechnung, Forderung mit dem Antrag, Eingang, Verrechnung, Rücknahme.
 */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1994-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2025-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
  arbeitszeit: [800, 800, 800, 800, 800, 0, 0],
  urlaubstage: 300,
};

describe.skipIf(!testDatabaseUrl)("Erstattung der Krankenkasse (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-08-31";
  const ANTRAG = { beantragtAm: "2026-06-02", regel: "ohne", satz: 70_00 } as const;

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
    )`truncate openbuch_erstattungsantraege, openbuch_urlaub_buchungen, openbuch_sv_anlaesse, openbuch_abwesenheiten, openbuch_lohnangaben, openbuch_einstellungen, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, iban)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh', 'DE02120300000000202051')`;
  });

  async function entwurf(month: number, year = 2026) {
    const r = await lohn.abrechnen(actor, { year, month, zahltag: `${year}-${String(month).padStart(2, "0")}-26` });
    expect(r.fehler).toEqual([]);
    return (await sql`select * from payslips where year = ${year} and month = ${month}`)[0]!;
  }
  async function fest(month: number, year = 2026) {
    const p = await entwurf(month, year);
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, heute);
    return p;
  }
  const saldo = async (konto: string) =>
    Number(
      (await sql`select coalesce(sum(debit - credit), 0) as s from journal_lines l join journal_entries e on e.id = l.entry_id where l.account = ${konto}`)[0]!
        .s,
    );

  it("rechnet U1 aus der Abrechnung, bucht den Antrag als Forderung und nimmt ihn zurück", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { id: krank } = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-05-04", bis: "2026-05-15" });
    const p = await entwurf(5);
    expect((await lohn.erstattungenSeite(heute)).zeilen).toEqual([]);
    await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, heute);

    const [zeile] = (await lohn.erstattungenSeite(heute)).zeilen;
    // Zwölf von 31 Tagen; ohne hinterlegten Tarif gilt der Höchstsatz
    expect(zeile).toMatchObject({ art: "krank", von: "2026-05-04", bis: "2026-05-15", status: "offen", fortgezahlt: 1161_29, betrag: 929_03 });
    expect((await lohn.erstattungHinweis(heute))!.text).toContain("929,03");
    // KV 7,3 + 1,45, RV 9,3, AV 1,3, PV 1,8 = 21,15 % von 3.000 €
    const seite = (await lohn.erstattungSeite(krank!, "2026-05", heute))!;
    expect(seite.arbeitgeberanteilMonat).toBe(634_50);
    expect(JSON.stringify(seite.gemeinsam)).toContain("Beispiel");

    const { id: antrag } = await lohn.vermerkeAntrag(actor, { ...ANTRAG, abwesenheitId: krank!, monat: "2026-05", fortgezahlt: 1200_00 }, heute);
    expect(await saldo("1520")).toBe(840_00);
    expect(await saldo("2749")).toBe(-840_00);
    const [buchung] = await sql`select date::text, description from journal_entries where source_id = ${antrag}`;
    expect(buchung).toMatchObject({ date: "2026-05-31", description: "Lohn Mai 2026 · Erstattung U1 · Lena Beispiel" });
    expect((await lohn.erstattungSeite(krank!, "2026-05", heute))!).toMatchObject({ status: "beantragt" });
    expect(await lohn.offeneErstattungen()).toEqual([{ betrag: 840_00, kasse: "Techniker Krankenkasse", umlage: "u1", monat: "Mai 2026" }]);
    expect((await lohn.erstattungPdf(krank!, "2026-05", heute))!.pdf.length).toBeGreaterThan(1000);
    await expect(lohn.vermerkeAntrag(actor, { ...ANTRAG, abwesenheitId: krank!, monat: "2026-05", fortgezahlt: 1200_00 }, heute)).rejects.toThrow(
      "steht schon da",
    );
    await expect(lohn.loescheAbwesenheit(actor, { id: krank!, employeeId: id })).rejects.toThrow("Erstattungsantrag vom 02.06.2026");

    await lohn.antragZuruecknehmen(actor, antrag, heute);
    expect([await saldo("1520"), await saldo("2749")]).toEqual([0, 0]);
    // Der nächste Vorschlag rechnet mit dem, was der Krankenkasse zuletzt gesagt wurde, nur wenn es galt
    expect((await lohn.erstattungSeite(krank!, "2026-05", heute))!).toMatchObject({ status: "offen", vorgabe: { satz: 80_00 } });
  });

  it("rechnet auch für 2025 und vermerkt keinen Antrag über 0 €", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, art: "minijob", monatsgehalt: 400_00, u1Satz: 0 });
    const { id: krank } = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2025-10-06", bis: "2025-10-17" });
    await fest(10, 2025);
    // Zwölf von 31 Tagen sind 154,84 €, davon 80 %
    expect((await lohn.erstattungenSeite(heute)).zeilen).toMatchObject([{ monat: "2025-10", fortgezahlt: 154_84, betrag: 123_87, grenze: 8050_00 }]);
    const antrag = { ...ANTRAG, abwesenheitId: krank!, monat: "2025-10", beantragtAm: "2025-11-03" };
    await expect(lohn.vermerkeAntrag(actor, { ...antrag, fortgezahlt: 1, satz: 1 }, heute)).rejects.toThrow("ergibt der Antrag 0,00");
    await lohn.vermerkeAntrag(actor, { ...antrag, fortgezahlt: 154_84, satz: 80_00 }, heute);
    expect(await saldo("1520")).toBe(123_87);
  });

  it("begrenzt die U1 nur auf die Beitragsbemessungsgrenze, wenn es so in der Satzung der Kasse steht", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 9300_00, kvFreiwillig: true });
    const { id: krank } = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-05-04", bis: "2026-05-15" });
    const { id: wieder } = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "krank", von: "2026-06-08", bis: "2026-06-12" });
    await fest(5);
    await fest(6);
    const seite = async (abwesenheit: string, monat: string) => (await lohn.erstattungSeite(abwesenheit, monat, heute))!;
    // 9.300 € × 12 / 31 = 3.600 €; begrenzt 3.600 € × 8.450 / 9.300 = 3.270,97 €
    expect(await seite(krank!, "2026-05")).toMatchObject({ fortgezahlt: 3600_00, grenze: 8450_00, vorgabe: { begrenzt: false }, betrag: 2880_00 });
    await lohn.vermerkeAntrag(actor, { ...ANTRAG, abwesenheitId: krank!, monat: "2026-05", fortgezahlt: 3600_00, satz: 80_00, begrenzt: true }, heute);
    expect(await saldo("1520")).toBe(2616_78);
    // 9.300 € × 5 / 30 = 1.550 €, die Wahl gilt für diese Kasse weiter: 1.408,33 €
    expect(await seite(wieder!, "2026-06")).toMatchObject({ vorgabe: { begrenzt: true }, betrag: 1126_66 });
  });

  it("lässt eine Abwesenheit mit Antrag nur so ändern, dass der Antrag seine Zeit behält", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const zeit = { employeeId: id, art: "krank", von: "2026-05-04", bis: "2026-05-15" } as const;
    const { id: krank } = await lohn.saveAbwesenheit(actor, zeit);
    const mai = await fest(5);
    const { id: antrag } = await lohn.vermerkeAntrag(actor, { ...ANTRAG, abwesenheitId: krank!, monat: "2026-05", fortgezahlt: 1161_29 }, heute);
    for (const neu of [{ von: "2026-06-01", bis: "2026-06-05" }, { bis: "2026-05-13" }, { art: "unbezahlt" as const }]) {
      await expect(lohn.saveAbwesenheit(actor, { ...zeit, id: krank!, ...neu })).rejects.toThrow(
        "Erstattung für Mai 2026 (04.05.2026 bis 15.05.2026) ist beantragt",
      );
    }
    await lohn.saveAbwesenheit(actor, { ...zeit, id: krank!, bis: "2026-05-20", notiz: "Folgebescheinigung" });
    // Auch wenn die Abrechnung storniert ist, bleibt der gebuchte Antrag erreichbar
    await lohn.stornieren(actor, { id: mai.id, grund: "Falscher Lohn" }, heute);
    expect((await lohn.erstattungenSeite(heute)).zeilen).toMatchObject([{ status: "beantragt", antrag: { id: antrag } }]);
    await lohn.antragZuruecknehmen(actor, antrag, heute);
    expect((await lohn.erstattungenSeite(heute)).zeilen).toEqual([]);
    await lohn.saveAbwesenheit(actor, { ...zeit, id: krank!, bis: "2026-05-13" });
  });

  it("mindert mit einer Verrechnung, was an die Kasse zu zahlen ist", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { id: verbot } = await lohn.saveAbwesenheit(actor, {
      ...{ employeeId: id, art: "beschaeftigungsverbot", von: "2026-05-11", bis: "2026-06-30" },
      angaben: { verbot: "aerztlich", termin: "2026-10-01", phasen: [] },
    });
    await fest(5);
    const vorher = await saldo("1742");
    const seite = (await lohn.erstattungSeite(verbot!, "2026-05", heute))!;
    // U2: alles, mit den tatsächlichen Beiträgen; 21 von 31 Tagen
    expect(seite).toMatchObject({
      art: "beschaeftigungsverbot",
      fortgezahlt: 2032_26,
      vorgabe: { regel: "tatsaechlich", satz: 100_00 },
      betrag: 2032_26 + 429_82,
    });
    const { id: antrag } = await lohn.vermerkeAntrag(
      actor,
      { ...ANTRAG, abwesenheitId: verbot!, monat: "2026-05", fortgezahlt: 2100_00, regel: "tatsaechlich", satz: 100_00, betrag: 2500_00, gutschrift: true },
      heute,
    );
    expect(await lohn.offeneErstattungen()).toEqual([]);
    await lohn.antragVerrechnet(actor, { id: antrag, am: "2026-06-26" }, heute);
    expect(await saldo("1520")).toBe(0);
    expect((await saldo("1742")) - vorher).toBe(2500_00);
    expect((await lohn.erstattungSeite(verbot!, "2026-05", heute))!.status).toBe("erhalten");
    await expect(lohn.antragVerrechnet(actor, { id: antrag, am: "2026-06-26" }, heute)).rejects.toThrow("schon seit dem 26.06.2026");
  });

  it("schlägt den Zuschuss zum Mutterschaftsgeld vor, rechnet Monate nur mit ihm ab und lässt ihn erstatten", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const [, , maerz] = [await fest(1), await fest(2), await fest(3)];
    const angaben = { termin: "2026-05-20" };
    const frist = schutzfrist(angaben)!;
    expect(frist).toEqual({ von: "2026-04-08", bis: "2026-07-15" });
    const { id: mutter } = await lohn.saveAbwesenheit(actor, { employeeId: id, art: "mutterschutz", ...frist, angaben });
    const jeTag = Math.round((maerz.netto * 3) / 90) - 13_00;
    expect(await lohn.zuschuesseDesMonats(2026, 4)).toEqual([{ employeeId: id, abwesenheitId: mutter, tage: 23, jeTag, betrag: 23 * jeTag, eingetragen: 0 }]);
    const stand = (await lohn.abwesenheitenDerPerson(id, heute))!;
    expect(stand.zuschuesse[0]).toMatchObject({
      jeTag,
      monate: [{ name: "März 2026", netto: maerz.netto, geschaetzt: false }, { name: "Februar 2026" }, { name: "Januar 2026" }],
    });

    for (const monat of [4, 5]) await lohn.zuschussUebernehmen(actor, { employeeId: id, jahr: 2026, monat });
    expect(await lohn.zuschuesseDesMonats(2026, 4)).toEqual([]);
    const april = await fest(4);
    // Sieben Tage Lohn und 23 Tage Zuschuss
    expect(april.sv_tage).toBe(7);
    expect(april.bestandteile.map((b: { lohnart: string; betrag: number }) => [b.lohnart, b.betrag])).toEqual([
      [undefined, 700_00],
      ["mutterschaftszuschuss", 23 * jeTag],
    ]);
    const mai = await fest(5);
    expect(mai).toMatchObject({ sv_tage: 0, lohnsteuer: 0, auszahlung: 31 * jeTag });
    const zeilen = (await lohn.erstattungenSeite(heute)).zeilen;
    expect(zeilen.map((z) => [z.monat, z.von, z.bis, z.betrag])).toEqual([
      ["2026-05", "2026-05-01", "2026-05-31", 31 * jeTag],
      ["2026-04", "2026-04-08", "2026-04-30", 23 * jeTag],
    ]);
    // Ein von Hand eingetragenes Netto geht vor
    await lohn.saveAbwesenheit(actor, { id: mutter, employeeId: id, art: "mutterschutz", ...frist, angaben: { ...angaben, nettoJeTag: 60_00 } });
    expect(await lohn.zuschuesseDesMonats(2026, 6)).toMatchObject([{ tage: 30, jeTag: 47_00, betrag: 1410_00 }]);
  });

  /** Mutterschutz mit dem Zuschuss je Tag, wie er in seinem ersten Monat gilt */
  async function zuschuss(id: string, termin: string, von = schutzfrist({ termin })!.von) {
    const zeit = { employeeId: id, art: "mutterschutz", von, bis: schutzfrist({ termin })!.bis } as const;
    const { id: abwesenheit } = await lohn.saveAbwesenheit(actor, { ...zeit, angaben: { termin } });
    return { zeit: { ...zeit, id: abwesenheit! }, stand: (await lohn.abwesenheitenDerPerson(id, heute))!.zuschuesse[0]! };
  }

  it("rechnet den Zuschuss beim Stundenlohn mit den bezahlten Überstunden der drei Monate", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 1, stundenlohn: 20_00 });
    for (const m of [1, 2, 3]) {
      await lohn.saveLohnangabe(actor, { employeeId: id, von: `2026-0${m}`, lohnart: "stunden", menge: 173_33 });
      await lohn.saveLohnangabe(actor, { employeeId: id, von: `2026-0${m}`, lohnart: "ueberstunden", menge: 17_33 });
      expect((await fest(m)).netto).toBe(2504_58);
    }
    // 2.504,58 € für 190,66 Stunden; 40 Stunden und 3 × 17,33 / 13 Überstunden in der Woche
    expect((await zuschuss(id, "2026-05-20")).stand).toMatchObject({ nettoJeTag: 82_57, jeTag: 69_57 });
  });

  it("nimmt die Monate vor dem gesetzlichen Beginn der Schutzfrist, auch wenn sie in die Frist hinein arbeitet", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 2606_00 });
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "provision", von: "2026-04", betrag: 900_00 });
    for (const m of [1, 2, 3, 4]) await fest(m);
    const { stand } = await zuschuss(id, "2026-05-20", "2026-05-04");
    expect(stand).toMatchObject({ nettoJeTag: 61_00, monate: [{ name: "März 2026" }, { name: "Februar 2026" }, { name: "Januar 2026" }] });
    expect(await lohn.zuschuesseDesMonats(2026, 5)).toMatchObject([{ tage: 28, betrag: 28 * 48_00 }]);
  });

  it("teilt einen von Monat zu Monat anderen Lohn durch die Kalendertage", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 2400_00 });
    for (const [m, entgelt] of [
      [3, 2400_00],
      [4, 3000_00],
      [5, 2800_00],
    ] as const) {
      const p = await entwurf(m);
      if (entgelt !== 2400_00) await lohn.entwurfNeuBerechnen(actor, { id: p.id, entgelt, grund: "Lohn nach Leistung" });
      await lohn.festschreiben(actor, { id: p.id, gegengeprueft: true }, heute);
    }
    // 1.711,09 + 2.054,42 + 1.941,00 = 5.706,51 € in 92 Tagen, nicht in 90
    expect((await zuschuss(id, "2026-07-20")).stand).toMatchObject({ nettoJeTag: 62_03, monate: [{ tage: 31 }, { tage: 30 }, { tage: 31 }] });
  });

  it("teilt ein festes Gehalt auch mit Provision durch 90", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 2400_00 });
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "provision", von: "2026-04", betrag: 600_00 });
    for (const m of [3, 4, 5]) await fest(m);
    // 1.711,09 + 2.054,42 + 1.711,09 = 5.476,60 €, obwohl März bis Mai 92 Tage haben
    expect((await zuschuss(id, "2026-07-20")).stand).toMatchObject({ nettoJeTag: 60_85 });
  });

  it("trägt neben einem wiederkehrenden Zuschuss nur den Rest ein und lässt festgeschriebene Monate stehen", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, monatsgehalt: 2606_00 });
    for (const m of [1, 2, 3]) await fest(m);
    const { zeit } = await zuschuss(id, "2026-05-20");
    const eintraege = async () =>
      (await sql`select von::text, intervall, betrag from openbuch_lohnangaben where lohnart = 'mutterschaftszuschuss' order by von, betrag`).map((a) => [
        a.von,
        a.intervall,
        Number(a.betrag),
      ]);
    // April 23 Tage und Mai 31 Tage je 48 €
    await lohn.saveLohnangabe(actor, { employeeId: id, lohnart: "mutterschaftszuschuss", von: "2026-04", intervall: "monatlich", betrag: 1200_00 });
    await expect(lohn.zuschussUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 4 })).rejects.toThrow("April 2026 schon wiederkehrend eingetragen");
    await lohn.zuschussUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 5 });
    expect(await eintraege()).toEqual([
      ["2026-04-01", "monatlich", 1200_00],
      ["2026-05-01", "einmal", 288_00],
    ]);
    expect(await lohn.zuschuesseDesMonats(2026, 5)).toEqual([]);

    await fest(4);
    await fest(5);
    await lohn.saveAbwesenheit(actor, { ...zeit, angaben: { termin: "2026-05-20", nettoJeTag: 13_00 } });
    await expect(lohn.zuschussUebernehmen(actor, { employeeId: id, jahr: 2026, monat: 5 })).rejects.toThrow("Mai 2026 ist festgeschrieben");
    expect(await eintraege()).toHaveLength(2);
  });

  it("nimmt Teilzeit in der Elternzeit nur in ihrer Zeit in die Abrechnung", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const zeit = { employeeId: id, art: "elternzeit", von: "2026-04-01", bis: "2026-08-31" } as const;
    await expect(lohn.saveAbwesenheit(actor, { ...zeit, angaben: { phasen: [{ von: "2026-03-01", bis: null }] } })).rejects.toThrow(
      "nicht ganz in der Elternzeit",
    );
    await lohn.saveAbwesenheit(actor, { ...zeit, angaben: { phasen: [{ von: "2026-06-16", bis: "2026-07-31" }] } });
    expect((await sql`select von::text, bis::text from openbuch_sv_anlaesse where art = 'elternzeit' order by von`).map((a) => ({ ...a }))).toEqual([
      { von: "2026-04-01", bis: "2026-06-15" },
      { von: "2026-08-01", bis: "2026-08-31" },
    ]);
    expect(await entwurf(6)).toMatchObject({ brutto: 1500_00, sv_tage: 15 });
  });
});
