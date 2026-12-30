import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "../lohn/employees.ts";

/*
 * Beiträge und Lohnsteuer in einer SEPA-Datei, Zahlungsliste und Lohn bar aus der Kasse mit Postgres (docs/lohn-buchung.md)
 */

const KONTO = "DE89370400440532013000";
const TK_IBAN = "DE02120300000000202051";
const FA_IBAN = "DE75512108001245126199";

const MAX: EmployeeInput = {
  vorname: "Max",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1980-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
  krankenversicherung: "gesetzlich",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "431143111",
  svNummer: "12120480m123",
  eintritt: "2026-10-01",
  iban: "DE12500105170648489890",
};
const TK = "beitragsnachweis:2026-10:15027365";
const LSTA = "lsta:2026-10";

describe.skipIf(!testDatabaseUrl)("Beiträge und Lohnsteuer zahlen (Postgres)", () => {
  let lohn: typeof import("../lohn/index.ts");
  let bank: typeof import("../bank/index.ts");
  let sv: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-20";
  const now = new Date("2026-10-20T08:00:00Z");
  const state = { konto: "" };

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("../lohn/index.ts");
    bank = await import("../bank/index.ts");
    sv = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_krankenkassen, openbuch_einstellungen, openbuch_sepa_abgaben, openbuch_lohn_barzahlungen, openbuch_iban_sperren, sepa_transfers, bank_accounts,
      cash_entries, sv_portal_filings, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, finanzamt, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'Finanzamt Bremen', 'SKR03', 'ist', 'einzelunternehmen')`;
    const [k] = await sql<{ id: string }[]>`insert into bank_accounts (name, iban) values ('Geschäftskonto', ${KONTO}) returning id`;
    state.konto = k!.id;
    await lohn.saveEmployee(actor, null, MAX);
  });

  const kasse = async (werte: object = {}) => {
    const [vorhanden] = (await lohn.listKassen()).filter((k) => k.betriebsnummer === "15027365");
    return lohn.saveKasse(actor, { id: vorhanden?.id ?? null, name: "Techniker Krankenkasse", betriebsnummer: "15027365", iban: TK_IBAN, ...werte });
  };
  const betrieb = (werte: object = {}) => lohn.saveLohnbetrieb(actor, { betriebsnummer: "12345678", finanzamtIban: FA_IBAN, ...werte });
  const abgaben = () => sv.lohnAbgaben(2026, 10, heute);
  /** IBAN und Betrag, wie sie die Seite jetzt zeigt; Unbekanntes bleibt für die Meldung stehen */
  const auswahl = async (gegenstaende: string[]) => {
    const liste = await abgaben();
    return gegenstaende.map((gegenstand) => {
      const a = liste.find((x) => x.gegenstand === gegenstand);
      return { gegenstand, iban: a?.iban ?? "", betrag: a?.offen ?? 0 };
    });
  };
  const datei = async (gegenstaende: string[], gesehen?: Awaited<ReturnType<typeof auswahl>>) =>
    sv.createAbgabenTransfer(
      actor,
      { bankAccountId: state.konto, executionDate: "2026-10-27", year: 2026, month: 10, abgaben: gesehen ?? (await auswahl(gegenstaende)) },
      heute,
      now,
    );

  async function festschreiben() {
    await lohn.abrechnen(actor, { year: 2026, month: 10, zahltag: "2026-10-28" });
    const [p] = await sql<{ id: string }[]>`select id from payslips where locked_at is null`;
    await lohn.festschreiben(actor, { id: p!.id, gegengeprueft: true }, heute);
    return p!.id;
  }

  it("nennt je Empfänger Betrag, Fälligkeit und was zum Überweisen fehlt", async () => {
    // Vor dem Festschreiben: voraussichtliche Beiträge, aber noch keine Lohnsteuer
    expect(await abgaben()).toMatchObject([
      { gegenstand: TK, faellig: "2026-10-28", ausfuehrenBis: "2026-10-27", problem: "Deine Betriebsnummer fehlt: unter Einstellungen › Lohn eintragen" },
    ]);
    await lohn.saveLohnbetrieb(actor, { betriebsnummer: "12345678" });
    const id = await festschreiben();
    const [p] = await sql<{ sv: number; steuer: number }[]>`select (sv_arbeitnehmer + sv_arbeitgeber)::int as sv, (lohnsteuer + soli)::int as steuer
      from payslips where id = ${id}`;
    expect(await abgaben()).toMatchObject([
      { gegenstand: TK, empfaenger: "Techniker Krankenkasse", betrag: p!.sv, offen: p!.sv, problem: "IBAN fehlt: unter Personal › Krankenkassen eintragen" },
      {
        gegenstand: LSTA,
        empfaenger: "Finanzamt Bremen",
        betrag: p!.steuer,
        faellig: "2026-11-10",
        problem: "IBAN fehlt: unter Einstellungen › Lohn eintragen",
      },
    ]);
    await kasse();
    await betrieb();
    expect((await abgaben()).map((a) => a.problem)).toEqual([null, null]);
  });

  it("schreibt gewählte Beträge in eine SEPA-Datei und zahlt danach nur noch den Rest", async () => {
    await kasse();
    await betrieb();
    const geschaetzt = (await abgaben())[0]!;
    const erste = await datei([TK]);
    expect(erste.summe).toBe(geschaetzt.betrag);
    const xml = (await bank.sepaTransferFile(erste.id))!.xml;
    expect(xml).toContain(TK_IBAN);
    expect(xml).toContain("Betriebsnummer 12345678 Beitrag 10/2026");
    expect((await abgaben())[0]).toMatchObject({ vorbereitet: true, offen: geschaetzt.betrag, ueberweisungen: [{ transferId: erste.id }] });
    expect((await bank.listSepaTransfers())[0]).toMatchObject({ lohn: true, numberOfTransactions: 1 });

    // Mehr Lohn als geschätzt, bevor der Nachweis abgegeben ist: Der Rest geht in die nächste Datei
    const [e] = await sql<{ id: string }[]>`select id from employees`;
    await lohn.saveEmployee(actor, e!.id, { ...MAX, monatsgehalt: 4500_00 });
    await festschreiben();
    const [rest, steuer] = await abgaben();
    expect(rest).toMatchObject({ vorbereitet: false, offen: rest!.betrag - geschaetzt.betrag });
    expect(rest!.offen).toBeGreaterThan(0);
    const zweite = await datei([TK, LSTA]);
    expect(zweite.summe).toBe(rest!.offen + steuer!.betrag);
    expect((await bank.sepaTransferFile(zweite.id))!.xml).toContain("Steuernummer 60/145/12345 Lohnsteuer Oktober 2026");
    expect((await abgaben()).every((a) => a.vorbereitet)).toBe(true);
    await expect(sql`delete from openbuch_sepa_abgaben`).rejects.toThrow();
  });

  it("erzeugt keine Datei, wenn sich IBAN oder Betrag geändert haben, seit die Liste offen ist", async () => {
    await kasse();
    await betrieb();
    const gesehen = await auswahl([TK]);
    await kasse({ iban: FA_IBAN });
    await expect(datei([TK], gesehen)).rejects.toThrow(`Techniker Krankenkasse: Die IBAN hat sich geändert, sie ist jetzt ${FA_IBAN}. Lade die Seite neu`);
    await kasse();
    const [e] = await sql<{ id: string }[]>`select id from employees`;
    await lohn.saveEmployee(actor, e!.id, { ...MAX, monatsgehalt: 4500_00 });
    await expect(datei([TK], gesehen)).rejects.toThrow(/Techniker Krankenkasse: Der Betrag ist jetzt .* statt /);
    expect(await sql`select id from sepa_transfers`).toHaveLength(0);
    // Mit Leerzeichen angezeigt ist es dieselbe
    const [neu] = await auswahl([TK]);
    expect(await datei([TK], [{ ...neu!, iban: neu!.iban.replace(/(.{4})/g, "$1 ") }])).toMatchObject({ summe: neu!.betrag });
  });

  it("überweist nach der Abgabe den gemeldeten Betrag und nichts, was abgebucht wird", async () => {
    await kasse();
    await betrieb({ finanzamtLastschrift: true });
    const gemeldet = (await abgaben())[0]!.betrag;
    await sv.vermerken(actor, { gegenstand: TK, datum: heute }, heute);
    const [e] = await sql<{ id: string }[]>`select id from employees`;
    await lohn.saveEmployee(actor, e!.id, { ...MAX, monatsgehalt: 4500_00 });
    await festschreiben();
    expect(await abgaben()).toMatchObject([
      { gegenstand: TK, betrag: gemeldet, lastschrift: false },
      { gegenstand: LSTA, lastschrift: true, problem: null },
    ]);
    await expect(datei([LSTA])).rejects.toThrow("Finanzamt Bremen bucht per Lastschrift ab");
    // Ein Mandat gilt erst ab dem Tag, an dem es erteilt ist
    await kasse({ zahlungsart: "lastschrift", mandatAm: "2026-10-29" });
    expect((await abgaben())[0]).toMatchObject({ lastschrift: false });
    await kasse({ zahlungsart: "lastschrift", mandatAm: "2026-10-01" });
    await expect(datei([TK])).rejects.toThrow("bucht per Lastschrift ab");
    await expect(datei(["beitragsnachweis:2026-10:99999999"])).rejects.toThrow("steht nicht mehr in der Liste");
  });

  it("zahlt Lohn bar aus der Kasse, mit Quittung, und lässt ihn nach dem Storno wieder offen", async () => {
    await betrieb();
    const payslipId = await festschreiben();
    const [p] = await sql<{ auszahlung: number }[]>`select auszahlung::int from payslips where id = ${payslipId}`;
    await expect(bank.zahleLohnBar(actor, { payslipId, date: heute }, heute)).rejects.toThrow("Kassenbestand würde");
    await bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 5000_00 }, heute);
    const bar = await bank.zahleLohnBar(actor, { payslipId, date: heute }, heute);
    expect(bar).toMatchObject({ betrag: p!.auszahlung, datum: heute });
    expect(await bank.kassenstand()).toBe(5000_00 - p!.auszahlung);
    const zeilen = await sql<{ account: string; debit: number; credit: number }[]>`select l.account, l.debit::int, l.credit::int from journal_lines l
      join cash_entries c on c.journal_entry_id = l.entry_id where c.id = ${bar.cashEntryId} order by l.account`;
    expect(zeilen).toEqual([
      { account: "1000", debit: 0, credit: p!.auszahlung },
      { account: "1740", debit: p!.auszahlung, credit: 0 },
    ]);
    expect((await bank.lohnZahlungen(2026, 10)).abrechnungen[0]).toMatchObject({ bar: { nummer: bar.nummer } });
    await expect(bank.zahleLohnBar(actor, { payslipId, date: heute }, heute)).rejects.toThrow("schon bar ausgezahlt");
    await expect(
      bank.createLohnTransfer(actor, { bankAccountId: state.konto, executionDate: "2026-10-28", abrechnungen: [{ payslipId, iban: MAX.iban! }] }, now),
    ).rejects.toThrow("schon bar ausgezahlt");
    const quittung = await bank.lohnquittungDatei(payslipId);
    expect(quittung!.filename).toContain("Quittung-Lohn-Oktober-2026-Max-Beispiel");
    expect(new TextDecoder().decode(quittung!.pdf.slice(0, 5))).toBe("%PDF-");

    const liste = await sv.zahlungslisteDatei(2026, 10, "csv", heute);
    expect(liste.csv).toContain("Bar am 20.10.2026, Kassenbuch Nr. 2");
    const pdf = await sv.zahlungslisteDatei(2026, 10, "pdf", heute);
    expect(pdf.pdf?.length).toBeGreaterThan(1000);

    await bank.storniereKassenzeile(actor, { id: bar.cashEntryId, grund: "Doch überwiesen", am: "heute" }, heute);
    expect((await bank.lohnZahlungen(2026, 10)).abrechnungen[0]!.bar).toBeNull();
    expect(await bank.lohnquittungDatei(payslipId)).toBeNull();
    expect(await bank.kassenstand()).toBe(5000_00);
  });

  it("steht unter „Überweisungen“: nichts an eine gesperrte IBAN, Abgaben als Lohn, bar ausgezahlter Lohn nicht mehr offen", async () => {
    const zahlungen = await import("../zahlungen/index.ts");
    const { mitSicht } = await import("../../rechte/sicht.ts");
    await kasse();
    await betrieb();
    const payslipId = await festschreiben();
    const eingabe = { bankAccountId: state.konto, executionDate: "2026-10-27", year: 2026, month: 10, abgaben: await auswahl([TK, LSTA]) };
    await zahlungen.sperren(actor, { iban: TK_IBAN, grund: "Gefälschter Brief" });
    await expect(zahlungen.abgabendateiErzeugen(actor, eingabe, heute, now)).rejects.toThrow("Techniker Krankenkasse: IBAN steht auf deiner Sperrliste");
    await zahlungen.entsperren(actor, (await zahlungen.listSperren())[0]!.id);
    const { id } = await zahlungen.abgabendateiErzeugen(actor, eingabe, heute, now);
    // Ein zweites Fenster, das die Datei noch nicht zeigt, erzeugt dieselben Zahlungen nicht noch einmal
    await expect(zahlungen.abgabendateiErzeugen(actor, eingabe, heute, now)).rejects.toThrow("gibt es schon eine Überweisung");

    const erzeugt = await zahlungen.erzeugteUeberweisungen({});
    expect(erzeugt.map((p) => [p.transferId, p.art, p.payslipId, p.iban]).sort()).toEqual([
      [id, "lohn", null, TK_IBAN],
      [id, "lohn", null, FA_IBAN],
    ]);
    expect(
      await mitSicht(
        (was) => was !== "lohn",
        () => zahlungen.erzeugteUeberweisungen({}),
      ),
    ).toEqual([]);

    const offen = async () => (await zahlungen.vorbereiteteZahlungen(now)).map((z) => z.key);
    expect(await offen()).toEqual([`lohn:${payslipId}`]);
    await bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 5000_00 }, heute);
    await zahlungen.lohnBarAuszahlen(actor, { payslipId, date: heute }, heute);
    expect(await offen()).toEqual([]);
  });

  it("zahlt nach Storno und neuer Abrechnung nur den Rest, bar wie per Datei, und nie mehr als offen ist", async () => {
    await betrieb();
    await bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 9000_00 }, heute);
    const erste = await festschreiben();
    const bar = await bank.zahleLohnBar(actor, { payslipId: erste, date: heute }, heute);
    await lohn.stornieren(actor, { id: erste, grund: "Zulage vergessen" }, heute);
    const gleiche = await festschreiben();
    expect((await bank.lohnZahlungen(2026, 10)).abrechnungen[0]).toMatchObject({ payslipId: gleiche, bar: { nummer: bar.nummer, payslipId: erste } });
    await expect(bank.zahleLohnBar(actor, { payslipId: gleiche, date: heute }, heute)).rejects.toThrow("schon bar ausgezahlt");
    const datei = (payslipId: string) =>
      bank.createLohnTransfer(actor, { bankAccountId: state.konto, executionDate: "2026-10-28", abrechnungen: [{ payslipId, iban: MAX.iban! }] }, now);
    await expect(datei(gleiche)).rejects.toThrow("schon bar ausgezahlt");

    await lohn.stornieren(actor, { id: gleiche, grund: "Zulage vergessen" }, heute);
    const [e] = await sql<{ id: string }[]>`select id from employees`;
    await lohn.saveLohnangabe(actor, { employeeId: e!.id, lohnart: "zulage", von: "2026-10", betrag: 300_00 });
    const hoehere = await festschreiben();
    const zeile = (await bank.lohnZahlungen(2026, 10)).abrechnungen[0]!;
    expect(zeile.amount).toBeGreaterThan(0);
    expect(zeile.amount).toBeLessThan(300_00);
    expect(zeile).toMatchObject({ bar: null, warning: expect.stringContaining("schon bar ausgezahlt; hier steht der Rest") });
    expect((await bank.sepaTransferFile((await datei(hoehere)).id))!.xml).toContain(`>${(zeile.amount / 100).toFixed(2)}<`);
    expect(await bank.zahleLohnBar(actor, { payslipId: hoehere, date: heute }, heute)).toMatchObject({ betrag: zeile.amount });
  });

  it("lehnt eine Auszahlung ab, wenn die Buchhaltung den Lohn schon als bezahlt führt", async () => {
    await betrieb();
    await bank.eroeffneKasse(actor, { date: "2026-10-01", amount: 9000_00 }, heute);
    const payslipId = await festschreiben();
    const [p] = await sql<{ auszahlung: number }[]>`select auszahlung::int from payslips where id = ${payslipId}`;
    const [imp] = await sql<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, format, sha256, added, skipped)
      values (${state.konto}, 'a.xml', 'camt053', 'a', 1, 0) returning id`;
    const [umsatz] = await sql<
      { id: string }[]
    >`insert into bank_transactions (import_id, bank_account_id, booking_date, value_date, amount, purpose, dedup_hash)
      values (${imp!.id}, ${state.konto}, ${heute}, ${heute}, ${-p!.auszahlung}, 'Gehalt von Hand', 'a') returning id`;
    await bank.allocate(actor, { transactionId: umsatz!.id, kind: "lohn", amount: -p!.auszahlung });
    const meldung = "Dieser Lohn ist laut Bankabgleich schon bezahlt.";
    await expect(bank.zahleLohnBar(actor, { payslipId, date: heute }, heute)).rejects.toThrow(meldung);
    await expect(
      bank.createLohnTransfer(actor, { bankAccountId: state.konto, executionDate: "2026-10-28", abrechnungen: [{ payslipId, iban: MAX.iban! }] }, now),
    ).rejects.toThrow(meldung);
  });
});
