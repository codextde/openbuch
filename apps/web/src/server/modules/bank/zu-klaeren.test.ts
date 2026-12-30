import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * „Zu klären“ im Bankabgleich: Ein Umsatz steht auf Durchlaufenden Posten, ohne Gewinn und Umsatzsteuer, die Hinweise vor
 * Voranmeldung, Jahreserklärung und Abschluss nennen ihn, und nach dem Aufheben bucht er auf sein richtiges Konto. SKR03 mit
 * Ist, SKR04 mit Soll und als GmbH, dazu das private Konto.
 */

const KONTEN = {
  SKR03: { bank: "1200", durchlaufend: "1590" },
  SKR04: { bank: "1800", durchlaufend: "1370" },
} as const;

describe.skipIf(!testDatabaseUrl)("Zu klären (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("./index.ts");
  let austausch: typeof import("../austausch/index.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let vorpruefung: typeof import("../auswertungen/vorpruefung.ts");
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    austausch = await import("../austausch/index.ts");
    reports = await import("../auswertungen/reports.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
    vorpruefung = await import("../auswertungen/vorpruefung.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", rechtsform = "einzelunternehmen", purpose = "geschaeft") {
    await leeren(sql)`truncate openbuch_rueckfrage_nachrichten, openbuch_rueckfragen, write_offs, allocations, bank_transactions, bank_imports, bank_accounts,
      journal_lines, journal_entries, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'DE89370400440532013000',
              ${kontenrahmen}, ${versteuerung}, ${rechtsform})`;
    const [konto] = await sql<
      { id: string }[]
    >`insert into bank_accounts (name, iban, purpose) values ('Giro', 'DE12120300001234567890', ${purpose}) returning id`;
    return konto!.id;
  }
  async function umsatz(konto: string, datum: string, betrag: number, gegenpartei = "Muster GmbH") {
    const [abruf] = await sql<{ id: string }[]>`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto}, 'Auszug', ${crypto.randomUUID().replaceAll("-", "").repeat(2)}, 'camt', 1, 0) returning id`;
    const [zeile] = await sql<
      { id: string }[]
    >`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash)
      values (${konto}, ${abruf!.id}, ${datum}, ${betrag}, ${gegenpartei}, 'Kd 4711', ${crypto.randomUUID()}) returning id`;
    return zeile!.id;
  }
  const salden = async () =>
    Object.fromEntries(
      (
        await sql<{ account: string; saldo: number }[]>`select account, sum(debit - credit)::int as saldo from journal_lines
        group by account having sum(debit - credit) <> 0 order by account`
      ).map((r) => [r.account, r.saldo]),
    );
  const hinweise = async (month: number) => {
    const monat = { year: 2026, month };
    const alle = await vorpruefung.vorpruefung(monat, await figures.computeVatFigures(monat), { heute: "2027-01-15" });
    return alle.filter(({ link }) => link === "/austausch").map(({ tone, text }) => `${tone}: ${text}`.replaceAll("\u00a0", " "));
  };

  for (const [kontenrahmen, versteuerung] of [
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)
    it(`${kontenrahmen}, ${versteuerung}: geparkt ohne Gewinn und Umsatzsteuer, danach mit dem richtigen Konto`, async () => {
      const k = KONTEN[kontenrahmen];
      const giro = await firma(kontenrahmen, versteuerung);
      const ausgabe = await umsatz(giro, "2026-10-05", -119_00);
      const eingang = await umsatz(giro, "2026-11-06", 50_00, "Unbekannt");
      await bank.allocate(actor, { kind: "zuKlaeren", transactionId: ausgabe, amount: -119_00, note: "Wofür war das?" });
      await bank.allocate(actor, { kind: "zuKlaeren", transactionId: eingang, amount: 50_00 });
      expect(await salden()).toEqual({ [k.bank]: -69_00, [k.durchlaufend]: 69_00 });
      const euer = await reports.euerForYear(2026);
      expect([euer.totalEinnahmen, euer.totalAusgaben]).toEqual([0, 0]);
      const oktober = await figures.computeVatFigures({ year: 2026, month: 10 });
      expect([oktober.kz81, oktober.kz66]).toEqual([0, 0]);

      expect(await austausch.zuKlaeren()).toMatchObject([
        { umsatzId: ausgabe, datum: "2026-10-05", gegenpartei: "Muster GmbH", betrag: -119_00, konto: "Giro", notiz: "Wofür war das?", fragen: 0 },
        { umsatzId: eingang, betrag: 50_00 },
      ]);
      expect(await hinweise(9)).toEqual([]);
      expect(await hinweise(10)).toEqual([
        "warn: Ein Umsatz über 119,00 € steht noch unter „Zu klären“. Umsatzsteuer und Vorsteuer daraus fehlen in der Meldung.",
      ]);
      expect(await hinweise(11)).toEqual([
        "warn: 2 Umsätze über 169,00 € stehen noch unter „Zu klären“. Umsatzsteuer und Vorsteuer daraus fehlen in der Meldung.",
      ]);

      const [geparkt] = await austausch.zuKlaeren();
      await bank.reverseAllocation(actor, geparkt!.id, geparkt!.datum);
      expect(await austausch.zuKlaerenStand()).toEqual({ anzahl: 1, summe: 50_00 });
      await bank.allocate(actor, { kind: "gebuehren", transactionId: ausgabe, amount: -119_00, reassignsId: geparkt!.id });
      expect((await reports.euerForYear(2026)).totalAusgaben).toBe(119_00);
      expect(await salden()).toMatchObject({ [k.bank]: -69_00, [k.durchlaufend]: -50_00 });
      expect(await hinweise(10)).toEqual([]);
    });

  it("schlägt „Zu klären“ für spätere Umsätze derselben Gegenpartei nicht vor", async () => {
    const giro = await firma("SKR03", "ist");
    for (const tag of ["2026-08-05", "2026-09-05"])
      await bank.allocate(actor, { kind: "zuKlaeren", transactionId: await umsatz(giro, tag, -20_00), amount: -20_00 });
    const detail = await bank.transactionDetail(await umsatz(giro, "2026-10-05", -20_00));
    expect(detail?.direct ?? null).toBeNull();
  });

  it("GmbH: hält den Jahresabschluss offen, bis alles zugeordnet ist", async () => {
    const giro = await firma("SKR04", "ist", "gmbh");
    const tx = await umsatz(giro, "2026-12-20", -80_00);
    await bank.allocate(actor, { kind: "zuKlaeren", transactionId: tx, amount: -80_00 });
    const { jahresabschluss } = await import("../jahresabschluss/index.ts");
    const fehler = async () =>
      ((await jahresabschluss(2026, "2027-02-01")) as { issues: { tone: string; text: string }[] }).issues.filter(({ text }) => text.includes("Zu klären"));
    expect(await fehler()).toMatchObject([{ tone: "fehler", text: expect.stringContaining("nach dem Abschluss geht das nicht mehr") }]);
    const [geparkt] = await austausch.zuKlaeren();
    await bank.reverseAllocation(actor, geparkt!.id, geparkt!.datum);
    expect(await fehler()).toEqual([]);
  });

  describe("Zahlung vom 20.12.2024, die Zuordnung am 15.1.2025 aufgehoben", () => {
    const abschluesse = () => import("../jahresabschluss/index.ts");
    /** Ein Umsatz, dessen Zuordnung im Folgejahr aufgehoben wurde und der seitdem mit diesem Tag neu bucht */
    async function aufgehoben() {
      const giro = await firma("SKR04", "ist", "gmbh");
      const transactionId = await umsatz(giro, "2024-12-20", -80_00);
      await bank.allocate(actor, { kind: "gebuehren", transactionId, amount: -80_00 });
      const [erste] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
      await bank.reverseAllocation(actor, erste!.id, "2025-01-15");
      return { transactionId, parken: () => bank.allocate(actor, { kind: "zuKlaeren", transactionId, amount: -80_00, reassignsId: erste!.id }) };
    }
    const geparkteHinweise = async (year: number) =>
      ((await (await abschluesse()).jahresabschluss(year, "2026-02-01")) as { issues: { tone: string; text: string }[] }).issues.filter(({ text }) =>
        text.includes("Zu klären"),
      );

    it("geparkt mit Datum 2025 hält sie 2024 offen; geklärt lassen sich beide Jahre abschließen", async () => {
      const { transactionId, parken } = await aufgehoben();
      await parken();
      const [geparkt] = await sql<{ id: string; date: string }[]>`select id, date::text from allocations a where kind = 'zuKlaeren'`;
      expect(geparkt!.date).toBe("2025-01-15");
      const { closeYear } = await abschluesse();
      await expect(closeYear(actor, 2024, "2026-02-01")).rejects.toThrow(/Ein Umsatz über 80,00.€ steht noch unter „Zu klären“/);

      await bank.reverseAllocation(actor, geparkt!.id, "2025-01-15");
      await bank.allocate(actor, { kind: "gebuehren", transactionId, amount: -80_00, reassignsId: geparkt!.id });
      expect(await closeYear(actor, 2024, "2026-02-01")).toMatchObject({ intact: true });
      expect(await closeYear(actor, 2025, "2026-02-01")).toMatchObject({ intact: true });
    });

    it("erst nach dem Abschluss 2024 geparkt ist sie nur noch ein Hinweis und sperrt 2025 nicht", async () => {
      const { parken } = await aufgehoben();
      const { closeYear } = await abschluesse();
      await closeYear(actor, 2024, "2026-02-01");
      await parken();
      expect(await geparkteHinweise(2025)).toMatchObject([{ tone: "hinweis", text: expect.stringContaining("nicht mehr aufheben") }]);
      expect(await closeYear(actor, 2025, "2026-02-01")).toMatchObject({ intact: true });
    });
  });

  it("gibt es auf einem privaten Konto nicht", async () => {
    const privat = await firma("SKR03", "ist", "einzelunternehmen", "privat");
    await expect(bank.allocate(actor, { kind: "zuKlaeren", transactionId: await umsatz(privat, "2026-10-05", -20_00), amount: -20_00 })).rejects.toThrow(
      /keinen Geschäftsvorfall/,
    );
  });
});
