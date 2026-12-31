import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/* Betriebsrente, vermögenswirksame Leistungen und Pfändungen von den Stammdaten bis zu Buchung, Anmeldung und Überweisung */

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
  monatsgehalt: 2500_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const KONTO = "DE12500105170648489890";
const VERSICHERUNG = "DE02120300000000202051";
const FONDS = "DE75512108001245126199";
const VORSORGE = {
  ...{ id: "11111111-1111-4111-8111-111111111111", weg: "direktversicherung" as const, anbieter: "Muster Leben", vertragsnummer: "DV 4711" },
  ...{ ab: "2026-10-01", umwandlung: 100_00, arbeitgeber: 100_00, foerderung: true, iban: VERSICHERUNG },
};
const VWL = {
  ...{ id: "22222222-2222-4222-8222-222222222222", institut: "Muster Fonds", vertragsnummer: "VL 1", ab: "2026-10-01" },
  ...{ betrag: 40_00, arbeitgeber: 26_59, iban: FONDS, zweck: "Depot 99" },
};
const HEUTE = "2026-12-29";

describe.skipIf(!testDatabaseUrl)("Betriebsrente, VWL und Pfändung im Lohn (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sv: typeof import("../sv-meldungen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    sv = await import("../sv-meldungen/index.ts");
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_pfaendungen, openbuch_lohn_korrekturen, openbuch_lohnangaben, openbuch_ueberweisung_vermerke, openbuch_sepa_abgaben, sepa_transfers, bank_accounts, payslip_cancellations, payslips, payroll_runs, employees,
      journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const abrechnen = async (month: number) => lohn.abrechnen(actor, { year: 2026, month, zahltag: `2026-${String(month).padStart(2, "0")}-26` });
  const abrechnung = async (employeeId: string, month: number) => {
    const [p] = await sql`select * from payslips p where employee_id = ${employeeId} and month = ${month}
      and not exists (select from payslip_cancellations c where c.payslip_id = p.id)`;
    return p!;
  };
  const festschreiben = async (employeeId: string, month: number) => {
    await abrechnen(month);
    const { id } = await abrechnung(employeeId, month);
    await lohn.festschreiben(actor, { id, gegengeprueft: true }, HEUTE);
    return id as string;
  };
  const posten = (p: Record<string, unknown>, lohnart: string) =>
    (p.bestandteile as { lohnart?: string; betrag: number }[]).filter((b) => b.lohnart === lohnart);
  const dritte = async (month: number) => (await sv.lohnAbgaben(2026, month, HEUTE)).filter((a) => a.art === "dritte");
  const ueberweisen = async (month: number) => {
    const [k] = await sql<{ id: string }[]>`insert into bank_accounts (name, iban) values (${`Geschäftskonto ${month}`}, ${KONTO})
      on conflict do nothing returning id`;
    const abgaben = (await dritte(month)).map(({ gegenstand, iban, offen }) => ({ gegenstand, iban, betrag: offen }));
    const bankAccountId = k?.id ?? (await sql<{ id: string }[]>`select id from bank_accounts limit 1`)[0]!.id;
    return sv.createAbgabenTransfer(actor, { bankAccountId, executionDate: "2026-12-30", year: 2026, month, abgaben }, HEUTE, new Date("2026-12-29T08:00:00Z"));
  };
  const korrigieren = async (employeeId: string, month: number, mehr: { entgelt?: number }) => {
    const { id } = await abrechnung(employeeId, month);
    const { folgen } = await lohn.korrekturVorschau(actor, { id, ...mehr }, HEUTE);
    await lohn.korrigieren(actor, { id, ...mehr, grund: "Test", verrechnung: "getrennt", gegengeprueft: true, altBezahlt: true }, HEUTE);
    return folgen;
  };

  it("bringt Beitrag, Förderbetrag und vermögenswirksame Leistungen in Buchung, Anmeldung und Überweisung", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, vorsorge: [VORSORGE], vwl: [VWL] });
    const payslipId = await festschreiben(id, 10);
    const p = await abrechnung(id, 10);
    // 2.500 € − 100 € Umwandlung + 26,59 € Anteil an den vermögenswirksamen Leistungen
    expect(p).toMatchObject({ brutto: 2426_59, steuer_brutto: 2426_59, sv_brutto: 2426_59 });
    expect(p.netto - p.auszahlung).toBe(40_00);
    const saldo = await sql`select account, sum(debit - credit)::int as saldo from journal_lines group by account`;
    const konten = Object.fromEntries(saldo.map((z) => [z.account, z.saldo]));
    // 100 € Umwandlung, 15 € Zuschuss und 100 € der Firma gehen an die Versicherung; 30 € davon kommen vom Finanzamt zurück
    expect(konten).toMatchObject({ "6140": 185_00, "6080": 26_59, "3725": -215_00, "3770": -40_00 });
    expect(Object.values(konten).reduce((s: number, n) => s + (n as number), 0)).toBe(0);

    const lsta = await lohn.lstaOverview({ year: 2026, zeitraum: 10 }, HEUTE);
    expect(lsta.kennzahlen).toMatchObject({ kz42: { lfdJahr: p.lohnsteuer }, kz45: 30_00, kz90: 1, kz48: p.lohnsteuer - 30_00 });

    expect(await dritte(10)).toMatchObject([
      { empfaenger: "Muster Fonds", betrag: 40_00, iban: FONDS, verwendungszweck: "Depot 99", faellig: "2026-10-26", problem: null, person: id },
      { empfaenger: "Muster Leben", betrag: 215_00, iban: VERSICHERUNG, verwendungszweck: "DV 4711 Lena Beispiel 10/2026", problem: null },
    ]);
    const liste = await sv.zahlungslisteDatei(2026, 10, "csv", HEUTE);
    expect(liste.csv).toContain("Betriebsrente Lena Beispiel");

    // Eine neue Bankverbindung ändert die Zahlung, nicht die Abrechnung
    const vorsorge = [{ ...VORSORGE, iban: "", lastschrift: true }];
    await lohn.saveEmployee(actor, id, { ...PERSON, vorsorge, vwl: [VWL] });
    expect((await dritte(10))[1]).toMatchObject({ lastschrift: true });
    expect((await lohn.monatsuebersicht(2026, 10)).zeilen[0]!.payslips.find((x) => x.id === payslipId)!.ueberholt).toBe(false);
  });

  it("überweist Beiträge in einer Datei und zeigt die Umsätze nur mit dem Recht für Lohn", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, vorsorge: [VORSORGE] });
    await festschreiben(id, 10);
    const [k] = await sql<{ id: string }[]>`insert into bank_accounts (name, iban) values ('Geschäftskonto', ${KONTO}) returning id`;
    const [z] = await dritte(10);
    const datei = await sv.createAbgabenTransfer(
      actor,
      {
        ...{ bankAccountId: k!.id, executionDate: "2026-12-30", year: 2026, month: 10 },
        abgaben: [{ gegenstand: z!.gegenstand, iban: z!.iban, betrag: z!.offen }],
      },
      HEUTE,
      new Date("2026-12-29T08:00:00Z"),
    );
    expect(datei.summe).toBe(215_00);
    expect((await dritte(10))[0]).toMatchObject({ vorbereitet: true });
    const [imp] = await sql<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${k!.id}, 'a.xml', 'camt053', 'a', 1, 0) returning id`;
    await sql`insert into bank_transactions (import_id, bank_account_id, booking_date, value_date, amount, purpose, counterparty_name, counterparty_iban, dedup_hash)
      values (${imp!.id}, ${k!.id}, ${HEUTE}, ${HEUTE}, ${-215_00}, 'DV 4711', 'Muster Leben', ${VERSICHERUNG}, 'a')`;
    const { lohnUmsatz } = await import("../bank/openbuch/lohn-umsaetze.ts");
    const { db } = await import("../../db/index.ts");
    const { bankTransactions } = (await import("../../db/index.ts")).schema;
    expect(await db.select({ lohn: lohnUmsatz }).from(bankTransactions)).toEqual([{ lohn: true }]);
  });

  it("zählt im Jahr, was schon frei war, auch aus dem bisherigen Programm", async () => {
    const vertrag = { ...VORSORGE, foerderung: false, arbeitgeber: 0, umwandlung: 300_00, zuschuss: 0 };
    const id = await lohn.saveEmployee(actor, null, { ...PERSON, vorsorge: [vertrag] });
    const werte = { arbeitslohn: 22_500_00, bavNr63: 3900_00 };
    await lohn.saveVortrag(actor, { employeeId: id, jahr: 2026, art: "system", bisMonat: 9, werte });
    await festschreiben(id, 10);
    // Bis 4.056 € beitragsfrei: noch 156 €, der Rest der 300 € ist beitragspflichtig, aber steuerfrei
    expect(await abrechnung(id, 10)).toMatchObject({ steuer_brutto: 2200_00, sv_brutto: 2344_00 });
    await abrechnen(11);
    expect(await abrechnung(id, 11)).toMatchObject({ steuer_brutto: 2200_00, sv_brutto: 2500_00 });
  });

  it("behält gepfändeten Lohn ein, bis die Forderung bezahlt ist", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    await festschreiben(id, 9);
    await abrechnen(10);
    const vorher = await abrechnung(id, 10);
    const pfaendung = {
      ...{ employeeId: id, art: "pfaendung" as const, glaeubiger: "Muster Inkasso", aktenzeichen: "12 M 34/26", zugestelltAm: "2026-10-05" },
      ...{ ab: "2026-10", forderung: 300_00, iban: VERSICHERUNG },
    };
    await expect(lohn.savePfaendung(actor, { ...pfaendung, ab: "2026-09" })).rejects.toThrow("festgeschrieben");
    await expect(lohn.savePfaendung(actor, { ...pfaendung, art: "unterhalt" })).rejects.toThrow("§ 850d ZPO");
    const pid = await lohn.savePfaendung(actor, pfaendung);

    // Der Entwurf rechnet sofort mit: 7/10 vom abgerundeten Netto über 1.587,40 €
    const entwurf = await abrechnung(id, 10);
    const pfaendbar = Math.round(((Math.floor(entwurf.netto / 1000) * 1000 - 1587_40) * 7) / 10);
    expect(posten(entwurf, "pfaendung")).toMatchObject([{ betrag: -pfaendbar }]);
    expect(entwurf.auszahlung).toBe(vorher.auszahlung - pfaendbar);
    await lohn.festschreiben(actor, { id: entwurf.id, gegengeprueft: true }, HEUTE);
    await festschreiben(id, 11);
    const november = await abrechnung(id, 11);
    expect(posten(november, "pfaendung")).toMatchObject([{ betrag: -Math.min(pfaendbar, 300_00 - pfaendbar) }]);
    const stand = async () => (await lohn.mitarbeiterSeite(id))!.pfaendungen;
    expect(await stand()).toMatchObject([{ id: pid, einbehalten: Math.min(2 * pfaendbar, 300_00), abrechnungen: 2 }]);
    expect(await dritte(10)).toMatchObject([{ empfaenger: "Muster Inkasso", betrag: pfaendbar, verwendungszweck: "12 M 34/26 Lena Beispiel 10/2026" }]);

    await expect(lohn.loeschePfaendung(actor, { id: pid, employeeId: id })).rejects.toThrow("schon Lohn einbehalten");
    // Storniert ist nichts einbehalten
    await lohn.stornieren(actor, { id: november.id, grund: "Falscher Monat" }, HEUTE);
    expect(await stand()).toMatchObject([{ einbehalten: pfaendbar, abrechnungen: 1 }]);
    await expect(sql`truncate openbuch_pfaendungen`).rejects.toThrow();
  });

  it("behält nach einer Korrektur, was der Gläubiger schon hat, als Guthaben und auf der Forderung", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const pfaendung = {
      ...{ employeeId: id, art: "pfaendung" as const, glaeubiger: "Muster Inkasso", aktenzeichen: "12 M 34/26", zugestelltAm: "2026-10-05" },
      ...{ ab: "2026-10", forderung: 200_00, iban: VERSICHERUNG },
    };
    const pid = await lohn.savePfaendung(actor, pfaendung);
    const gepfaendet = async (month: number) => posten(await abrechnung(id, month), "pfaendung").reduce((s, b) => s - b.betrag, 0);
    const stand = async () => (await lohn.mitarbeiterSeite(id))!.pfaendungen[0]!;
    await festschreiben(id, 10);
    const alt = await gepfaendet(10);
    expect((await ueberweisen(10)).summe).toBe(alt);

    // 100 € weniger Lohn: weniger pfändbar, überwiesen ist schon der alte Betrag
    const folgen = await korrigieren(id, 10, { entgelt: 2400_00 });
    const neu = await gepfaendet(10);
    expect(neu).toBeLessThan(alt);
    expect(folgen.find((f) => f.titel.startsWith("Pfändung Muster Inkasso: -"))).toMatchObject({
      text: expect.stringContaining("Auf die Forderung zählt es mit"),
      link: "/lohn?jahr=2026&monat=10",
    });
    expect(await dritte(10)).toMatchObject([
      { empfaenger: "Muster Inkasso", betrag: neu, offen: neu - alt, guthaben: true, problem: "Guthaben: Hier ist nichts zu zahlen" },
    ]);
    await expect(ueberweisen(10)).rejects.toThrow("Guthaben");
    expect(await stand()).toMatchObject({ einbehalten: neu, angerechnet: alt });
    // Im November geht nur noch der Rest der Forderung an den Gläubiger
    await festschreiben(id, 11);
    expect(await gepfaendet(11)).toBe(200_00 - alt);

    // Fällt die Pfändung im Oktober ganz weg, steht das Geld weiter da
    await korrigieren(id, 10, { entgelt: 1500_00 });
    expect(await gepfaendet(10)).toBe(0);
    expect(await dritte(10)).toMatchObject([{ empfaenger: "Muster Inkasso", iban: VERSICHERUNG, betrag: 0, offen: -alt, guthaben: true, person: id }]);
    expect((await sv.zahlungslisteDatei(2026, 10, "csv", HEUTE)).csv).toContain("zu viel überwiesen");
    expect(await stand()).toMatchObject({ abrechnungen: 1, einbehalten: 200_00 - alt, angerechnet: 200_00 });

    // Hat die Bank die Überweisung nicht ausgeführt, hat der Gläubiger nichts zu viel
    await sql`insert into openbuch_ueberweisung_vermerke (end_to_end_id, nicht_ausgefuehrt, created_by) select end_to_end_id, true, ${actor} from openbuch_sepa_abgaben`;
    expect(await dritte(10)).toEqual([]);
    expect(await stand()).toMatchObject({ id: pid, angerechnet: 200_00 - alt });
  });

  it("rechnet überwiesenes Geld auf die Forderung an, wenn eine Unterhaltspflicht dazukommt", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const pfaendung = {
      ...{ employeeId: id, art: "pfaendung" as const, glaeubiger: "Muster Inkasso", zugestelltAm: "2026-10-05", ab: "2026-10" },
      ...{ forderung: 300_00, iban: VERSICHERUNG },
    };
    const pid = await lohn.savePfaendung(actor, pfaendung);
    await festschreiben(id, 10);
    expect((await ueberweisen(10)).summe).toBe(120_82);
    await lohn.savePfaendung(actor, { ...pfaendung, id: pid, unterhaltspflichten: 1 });
    const folgen = await korrigieren(id, 10, {});
    expect(folgen.map((f) => f.titel.replaceAll("\u00a0", " "))).toContain("Pfändung Muster Inkasso: -120,82 €");
    expect(await dritte(10)).toMatchObject([{ empfaenger: "Muster Inkasso", betrag: 0, offen: -120_82, guthaben: true }]);
    expect((await lohn.mitarbeiterSeite(id))!.pfaendungen).toMatchObject([{ einbehalten: 0, angerechnet: 120_82 }]);
    await abrechnen(11);
    expect((await abrechnung(id, 11)).hinweise.join(" ").replaceAll("\u00a0", " ")).toContain("offen bleiben 179,18 €");
  });

  it("nennt nach einer Korrektur den Unterschied bei Betriebsrente, vermögenswirksamen Leistungen und Versorgungswerk", async () => {
    const versorgungswerk = { name: "Versorgungswerk der Architekten", mitgliedsnummer: "A 12", firmenzahler: true, iban: KONTO };
    const person = { ...PERSON, versorgungswerk };
    const id = await lohn.saveEmployee(actor, null, { ...person, vorsorge: [VORSORGE], vwl: [VWL] });
    await festschreiben(id, 10);
    const vorher = await dritte(10);
    const werk = vorher.find((d) => d.empfaenger.startsWith("Versorgungswerk"))!;
    await ueberweisen(10);
    // 50 € weniger Umwandlung, das sind mit dem Zuschuss 57,50 €; die vermögenswirksamen Leistungen fallen weg
    await lohn.saveEmployee(actor, id, { ...person, vorsorge: [{ ...VORSORGE, umwandlung: 50_00 }], vwl: [] });
    const folgen = await korrigieren(id, 10, {});
    const titel = folgen.map((f) => f.titel.replaceAll("\u00a0", " "));
    expect(titel.filter((t) => t.includes("Muster"))).toEqual([
      "Beitrag Direktversicherung Muster Leben: -57,50 €",
      "Vermögenswirksame Leistungen an Muster Fonds: -40,00 €",
    ]);
    const nachher = await dritte(10);
    expect(nachher.find((d) => d.empfaenger === "Muster Leben")).toMatchObject({ betrag: 157_50, offen: -57_50, guthaben: true });
    expect(nachher.find((d) => d.empfaenger === "Muster Fonds")).toMatchObject({ betrag: 0, offen: -40_00, guthaben: true, iban: FONDS });
    const mehr = nachher.find((d) => d.gegenstand === werk.gegenstand)!;
    expect(mehr).toMatchObject({ guthaben: false, offen: mehr.betrag - werk.betrag, problem: null });
    expect(titel.some((t) => t.includes("Versorgungswerk der Architekten: +"))).toBe(mehr.betrag > werk.betrag);
  });

  it("teilt nach der Uhrzeit der Zustellung und lässt gekennzeichnete Bezüge außen vor", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const basis = { employeeId: id, art: "pfaendung" as const, zugestelltAm: "2026-10-05", ab: "2026-10" };
    await lohn.savePfaendung(actor, { ...basis, glaeubiger: "Erste GmbH", forderung: 1000_00 });
    const zweite = { ...basis, glaeubiger: "Zweite GmbH", forderung: 3000_00 };
    const zid = await lohn.savePfaendung(actor, zweite);
    await abrechnen(10);
    const betraege = async () => posten(await abrechnung(id, 10), "pfaendung").map((b) => -b.betrag);
    const [erster, zweiter] = (await betraege()) as [number, number];
    const gesamt = erster + zweiter;
    expect(erster).toBe(Math.round(gesamt / 4));
    // Ohne Uhrzeit bei der ersten bleibt es beim Verhältnis, mit beiden kommt die frühere zuerst
    await lohn.savePfaendung(actor, { ...zweite, id: zid, zugestelltUm: "09:30" });
    expect(await betraege()).toEqual([erster, zweiter]);
    const [erste] = (await lohn.mitarbeiterSeite(id))!.pfaendungen;
    await lohn.savePfaendung(actor, { ...basis, glaeubiger: "Erste GmbH", forderung: 1000_00, id: erste!.id, zugestelltUm: "14:00" });
    expect(await betraege()).toEqual([gesamt]);
    await expect(lohn.savePfaendung(actor, { ...zweite, id: zid, zugestelltUm: "9 Uhr" })).rejects.toThrow("Uhrzeit");

    const zulage = { employeeId: id, lohnart: "zulage", von: "2026-10", betrag: 200_00 };
    const bezug = await lohn.saveLohnangabe(actor, zulage);
    expect((await betraege())[0]).toBeGreaterThan(gesamt);
    await lohn.saveLohnangabe(actor, { ...zulage, id: bezug, unpfaendbar: true });
    expect(await betraege()).toEqual([gesamt]);
    await expect(lohn.saveLohnangabe(actor, { ...zulage, lohnart: "abschlag", unpfaendbar: true })).rejects.toThrow("nicht als unpfändbar");
  });
});
