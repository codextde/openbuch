import { eq, sql as frag } from "drizzle-orm";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Welcher Umsatz Lohn ist oder Abgaben dazu, die niemand ohne das Recht für Lohn erfährt (Postgres). Alle Daten sind erfunden */

const FIRMA = "DE89370400440532013000";
const ERIKA = "DE02120300000000202051";
const KASSE = "DE40500105175407324931";

describe.skipIf(!testDatabaseUrl)("Umsätze zum Lohn (Postgres)", () => {
  let sql: postgres.Sql;
  let db: typeof import("../../../db/index.ts").db;
  let schema: typeof import("../../../db/index.ts").schema;
  let m: typeof import("./lohn-umsaetze.ts");
  // let: beforeEach legt sie je Test neu an
  let konto: string;
  let importId: string;

  interface Umsatz {
    betrag?: number;
    name?: string;
    iban?: string;
    zweck?: string;
    typ?: string;
    referenz?: string;
    tag?: string;
  }
  async function art({ betrag = -2_300_00, name = "Beispiel GmbH", iban = "", zweck = "", typ = "", referenz, tag = "2026-12-29" }: Umsatz) {
    const [neu] =
      await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, type, end_to_end_id, dedup_hash)
      values (${konto}, ${importId}, ${tag}, ${betrag}, ${name}, ${iban}, ${zweck}, ${typ}, ${referenz ?? null}, ${crypto.randomUUID()}) returning id`;
    const t = schema.bankTransactions;
    const [zeile] = await db.select({ lohn: m.lohnUmsatz, abgaben: m.lohnabgabenUmsatz }).from(t).where(eq(t.id, neu!.id));
    return zeile!.lohn ? "lohn" : zeile!.abgaben ? "abgaben" : null;
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ db, schema } = await import("../../../db/index.ts"));
    m = await import("./lohn-umsaetze.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_sepa_abgaben, openbuch_ueberweisung_posten, sepa_payslip_items, sepa_transfers, allocations, openbuch_krankenkassen, payslips, payroll_runs,
      employees, bank_transactions, bank_imports, bank_accounts, company cascade`;
    konto = (await sql`insert into bank_accounts (name, iban, purpose) values ('Geschäftskonto', ${FIRMA}, 'geschaeft') returning id`)[0]!.id;
    importId = (
      await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${konto}, 'a.csv', 'sha-a', 'csv', 0, 0) returning id`
    )[0]!.id;
  });

  const LOHN = [
    "Gehalt Dezember",
    "GEHALT12/2026",
    "Monatsgehalt",
    "13. Monatsgehalt 2026",
    "Nettolohn 12/2026",
    "Arbeitslohn",
    "Aushilfslohn KW 51",
    "LÖHNE 11/2026",
    "Loehne und Gehaelter",
    "Lohn-/Gehaltszahlung",
    "Gehaltsnachzahlung Oktober",
    "Lohnüberweisung",
    "Weihnachtsgeld 2026",
    "Urlaubsgeld",
    "Bezüge Dezember",
    "Versorgungsbezuege 12.2026",
    "Ausbildungsvergütung 1. Lehrjahr",
    "Arbeitsentgelt Dezember",
    "Entgeltabrechnung 12/2026",
    "Tantieme 2025",
    "Abfindung laut Vergleich",
    "Drittschuldnerzahlung Az 12 M 345/26",
    "Pfändung J. Muster",
    "Lohnpfaendung 12/2026",
    "Vermögenswirksame Leistungen",
    "VWL Muster 12/2026",
    "Aushilfe Dezember",
    "Minijobber November",
    "Salary December",
  ];
  const ABGABEN = [
    "LSt 12/2026",
    "STEUERNR 198/113/10010 LOHNST DEZ.26",
    "Lohnsteuer 4. Quartal",
    "Betriebsnummer 12345678 Beitrag 12/2026",
    "Gesamtsozialversicherungsbeitrag 12/2026",
    "SV-Beiträge Dezember",
    "Beitragsnachweis 12/26",
  ];
  const ANDERES = [
    "RE-2026-0042",
    "Miete Lagerhalle Dezember",
    "Stadtwerke Iserlohn Strom",
    "Grundsteuer Stadtlohn",
    "Lohnunternehmen Maier Mähdrusch",
    "Lohnsteuerhilfeverein Mitgliedsbeitrag",
    "Belohnung für Hinweis",
    "Betrag wird einbehalten",
    "Entgeltabschluss Girokonto",
    "Entgelt für Kontoführung 12/2026",
    "Umsatzsteuer 11/2026",
    "Leistung lst. Angebot 12",
    "Versicherungsprämie 2027",
  ];

  it("erkennt Lohn und Abgaben am Text und verwechselt sie nicht mit ähnlichen Wörtern", async () => {
    const erkannt = async (zwecke: readonly string[]) => {
      const arten: [string, string | null][] = [];
      for (const zweck of zwecke) arten.push([zweck, await art({ zweck })]);
      return arten;
    };
    expect(await erkannt(LOHN)).toEqual(LOHN.map((zweck) => [zweck, "lohn"]));
    expect(await erkannt(ABGABEN)).toEqual(ABGABEN.map((zweck) => [zweck, "abgaben"]));
    expect(await erkannt(ANDERES)).toEqual(ANDERES.map((zweck) => [zweck, null]));
  });

  it("erkennt die Zahlungsart der Bank und zurückgegebene Löhne; andere Eingänge sind keine", async () => {
    expect(await art({ typ: "SEPA-Überweisung SALA" })).toBe("lohn");
    expect(await art({ betrag: 2_300_00, zweck: "RETURN/AC04 Gehalt Dezember" })).toBe("lohn");
    expect(await art({ betrag: 2_300_00, zweck: "Rücküberweisung Gehalt Dezember" })).toBe("lohn");
    expect(await art({ betrag: 2_300_00, zweck: "Vergütung Beratung RE-2026-0042" })).toBeNull();
  });

  it("erkennt Mitarbeiter an IBAN und Namen, auch ohne Umlaute und in jeder Reihenfolge", async () => {
    await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt, iban)
      values (1, 'Jörg', 'Müßig', '1988-05-12', 'beschaeftigt', 450000, '2026-01-01', ${ERIKA})`;
    expect(await art({ name: "J. M.", iban: "de02 1203 0000 0000 2020 51" })).toBe("lohn");
    expect(await art({ name: "JOERG MUESSIG" })).toBe("lohn");
    expect(await art({ name: "Müßig, Jörg" })).toBe("lohn");
    expect(await art({ name: "Bausparkasse Beispiel", zweck: "Vertrag 4711 Müßig Jörg" })).toBe("lohn");
    expect(await art({ name: "Müßig GmbH" })).toBeNull();
  });

  it("erkennt Krankenkassen und Minijob-Zentrale als Abgaben, auch wenn der Text vom Minijob spricht", async () => {
    await sql`insert into openbuch_krankenkassen (name, betriebsnummer, iban) values ('Beispielkasse', '12345674', ${KASSE})`;
    expect(await art({ name: "Beispielkasse", iban: "DE40 5001 0517 5407 3249 31" })).toBe("abgaben");
    expect(await art({ name: "AOK Bayern" })).toBe("abgaben");
    expect(await art({ name: "Minijob-Zentrale", zweck: "Minijob Beitrag 12/2026" })).toBe("abgaben");
  });

  describe("Überweisungen aus OpenBuch", () => {
    const REFERENZ = "HABEN-00000000000000B1";
    async function datei(summe: number) {
      return (
        await sql`insert into sepa_transfers (bank_account_id, message_id, execution_date, number_of_transactions, control_sum, xml, created_at)
          values (${konto}, 'HABEN-0000000000000009', '2026-12-29', 2, ${summe}, '<x/>', '2026-12-28T09:00:00Z') returning id`
      )[0]!.id as string;
    }

    it("erkennt Lohn an der Referenz, an der IBAN und als Summe der ganzen Datei", async () => {
      const [person] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
        values (1, 'Erika', 'Mustermann', '1988-05-12', 'beschaeftigt', 450000, '2026-01-01') returning id`;
      const [lauf] = await sql`insert into payroll_runs (year, month, zahltag) values (2026, 12, '2026-12-29') returning id`;
      const [abrechnung] = await sql`insert into payslips (run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto,
          sv_brutto, pauschal_brutto, lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung,
          steuertage, sv_tage, stufe, gegenpruefen, pdf, sha256)
        values (${lauf!.id}, ${person!.id}, 2026, 12, '2026-12-29', '{"name": "Erika Mustermann"}', '[]', 230000, 230000, 230000, 0, 0, 0, 0, 0,
          0, 0, '{}', 230000, 230000, 30, 30, 'voll', false, ${Buffer.from("%PDF-1.7 Lohn")}, ${"d".repeat(64)}) returning id`;
      const id = await datei(4_600_00);
      await sql`insert into sepa_payslip_items (transfer_id, payslip_id, end_to_end_id, amount, creditor_name, creditor_iban, remittance)
        values (${id}, ${abrechnung!.id}, ${REFERENZ}, 230000, 'Erika Mustermann', ${ERIKA}, 'Zahlung Dezember')`;
      expect(await art({ name: "E. M.", referenz: REFERENZ })).toBe("lohn");
      expect(await art({ name: "E. M.", zweck: `Dezember EREF+${REFERENZ}` })).toBe("lohn");
      expect(await art({ name: "E. M.", iban: ERIKA })).toBe("lohn");
      expect(await art({ name: "", zweck: "Sammelüberweisung 2 Posten", betrag: -4_600_00 })).toBe("lohn");
      expect(await art({ name: "", zweck: "Sammelüberweisung 2 Posten", betrag: -4_600_01 })).toBeNull();
      expect(await art({ name: "", zweck: "Sammelüberweisung 2 Posten", betrag: -4_600_00, tag: "2027-02-01" })).toBeNull();
    });

    it("erkennt eine freie Überweisung, die zum Lohn gehört; eine andere freie ist keine", async () => {
      const id = await datei(900_00);
      const frei = (referenz: string, betrag: number, tag: string, iban: string, lohn: boolean) =>
        sql`insert into openbuch_ueberweisung_posten (transfer_id, end_to_end_id, art, ausfuehrung, betrag, empfaenger, iban, zweck, lohn)
          values (${id}, ${referenz}, 'frei', ${tag}, ${betrag}, 'E. M.', ${iban}, 'Darlehen', ${lohn})`;
      await frei("HABEN-00000000000000D1", 600_00, "2026-12-29", ERIKA, true);
      await frei("HABEN-00000000000000D2", 300_00, "2026-12-30", KASSE, false);
      expect(await art({ name: "E. M.", referenz: "HABEN-00000000000000D1" })).toBe("lohn");
      expect(await art({ name: "E. M.", iban: ERIKA })).toBe("lohn");
      expect(await art({ name: "", zweck: "Sammler", betrag: -600_00 })).toBe("lohn");
      expect(await art({ name: "E. M.", referenz: "HABEN-00000000000000D2", iban: KASSE })).toBeNull();
      expect(await art({ name: "", zweck: "Sammler", betrag: -300_00 })).toBeNull();
    });

    it("erkennt Beiträge und Lohnsteuer; die Umsatzsteuer an dasselbe Finanzamt gehört nicht dazu", async () => {
      const id = await datei(1_500_00);
      const abgabe = (referenz: string, name: string, iban: string) =>
        sql`insert into openbuch_sepa_abgaben (transfer_id, gegenstand, end_to_end_id, amount, creditor_name, creditor_iban, remittance)
          values (${id}, ${name}, ${referenz}, 75000, ${name}, ${iban}, '12/2026')`;
      await abgabe("HABEN-00000000000000C1", "Finanzamt Regensburg", "DE75512108001245126199");
      await abgabe("HABEN-00000000000000C2", "Beispielkasse", KASSE);
      expect(await art({ name: "Finanzamt Regensburg", referenz: "HABEN-00000000000000C1" })).toBe("abgaben");
      expect(await art({ name: "Finanzamt Regensburg", iban: "DE75512108001245126199", zweck: "Umsatzsteuer 11/2026" })).toBeNull();
      expect(await art({ name: "Kasse", iban: KASSE })).toBe("abgaben");
      expect(await art({ name: "", zweck: "Sammler", betrag: -1_500_00 })).toBe("abgaben");
    });
  });

  it("lässt sich als Bedingung einer Liste verwenden", async () => {
    await art({ zweck: "Gehalt Dezember" });
    await art({ zweck: "RE-1" });
    const t = schema.bankTransactions;
    const zeilen = await db.select({ zweck: t.purpose }).from(t).where(frag`not ${m.lohnUmsatz}`);
    expect(zeilen).toEqual([{ zweck: "RE-1" }]);
  });
});
