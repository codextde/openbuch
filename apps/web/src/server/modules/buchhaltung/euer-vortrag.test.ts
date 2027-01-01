import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Saldenvortrag bei der EÜR und Wechsel des Kontenrahmens (Postgres)", () => {
  let buchhaltung: typeof import("./index.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let eigene: typeof import("../eigene-konten/index.ts");
  let datenbank: typeof import("../../db/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const jahr = (y: number) => ({ from: `${y}-01-01`, to: `${y + 1}-01-01` });

  beforeAll(async () => {
    sql = await setupTestDb();
    buchhaltung = await import("./index.ts");
    auswertungen = await import("../auswertungen/index.ts");
    eigene = await import("../eigene-konten/index.ts");
    datenbank = await import("../../db/index.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_dauereinnahmen, asset_depreciations, assets, openbuch_kontenrahmen_konten, openbuch_bank_regeln, loans, bank_opening_balances, bank_transactions, bank_imports, bank_accounts,
      journal_lines, journal_entries, own_accounts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03')`;
  }, 60_000);

  const buche = (date: string, soll: string, haben: string, betrag: number) =>
    datenbank.db.transaction(async (tx) =>
      buchhaltung.post(tx, await buchhaltung.openBooks(tx), {
        date,
        description: `${soll} an ${haben}`,
        sourceType: "manuell",
        sourceId: crypto.randomUUID(),
        lines: [
          { account: soll, debit: betrag, credit: 0, taxCode: null },
          { account: haben, debit: 0, credit: betrag, taxCode: null },
        ],
      }),
    );
  const bankkonto = async (betrag: number, stichtag: string) => {
    const [konto] = await sql<
      { id: string }[]
    >`insert into bank_accounts (name, purpose, iban) values ('Girokonto', 'geschaeft', 'DE89370400440532013000') returning id`;
    await sql`insert into bank_opening_balances (bank_account_id, cutoff, amount, kind, source, decided_by) values (${konto!.id}, ${stichtag}, ${betrag}, 'set', 'eingabe', ${actor})`;
  };
  const salden = async (y: number) => new Map((await buchhaltung.saldenlisteMitVortrag(jahr(y))).map((r) => [r.account, r]));

  it("trägt Bank, Forderungen und Darlehen vor, Erlöse nicht, und gleicht auf 9000 aus", async () => {
    await bankkonto(500_000, "2024-12-31");
    await sql`insert into loans (name, lender, term, purpose, opening_balance, opening_date) values ('Hausbank', 'bank', 'ohne', 'betrieb', 200000, '2024-12-31')`;
    await buche("2025-05-02", "1200", "8200", 70_000);
    await buche("2025-06-02", "1400", "8200", 10_000);
    await buche("2025-07-01", "0630", "1200", 50_000);
    await buche("2026-02-01", "1200", "1400", 10_000);

    const erstes = await salden(2025);
    expect(erstes.get("1200")).toMatchObject({ eroeffnung: 500_000, vortrag: 500_000, soll: 70_000, haben: 50_000, saldo: 520_000 });
    const zweites = await salden(2026);
    expect(zweites.get("1200")).toMatchObject({ eroeffnung: 520_000, saldo: 530_000 });
    expect(zweites.get("1400")).toMatchObject({ eroeffnung: 10_000, haben: 10_000, saldo: 0 });
    expect(zweites.get("0630")).toMatchObject({ eroeffnung: -150_000, saldo: -150_000 });
    expect(zweites.get("9000")).toMatchObject({ eroeffnung: -380_000 });
    expect(zweites.has("8200")).toBe(false);
    expect([...zweites.values()].reduce((s, r) => s + r.saldo, 0)).toBe(0);
    // Meldungen und Abschlüsse lesen weiter ohne Vortrag
    expect((await buchhaltung.saldenliste(jahr(2026))).find((r) => r.account === "1200")).toMatchObject({ eroeffnung: 0, saldo: 10_000 });

    await sql`update company set datev_berater_nr = '1001', datev_mandant_nr = '1'`;
    const { bytes, filename } = await auswertungen.datevEroeffnungswerte(2026, new Date("2026-02-01T10:00:00Z"));
    expect(filename).toBe("EXTF_Buchungsstapel_2026-Eroeffnungswerte.csv");
    const saetze = new TextDecoder("windows-1252").decode(bytes).split("\r\n").slice(2).filter(Boolean);
    expect(saetze.map((s) => s.split(";").filter((_, i) => [0, 1, 6, 7, 9].includes(i)))).toEqual([
      ["1500,00", '"S"', "9000", "0630", "0101"],
      ["5200,00", '"S"', "1200", "9000", "0101"],
      ["100,00", '"S"', "1400", "9000", "0101"],
    ]);

    const blatt = await buchhaltung.kontenblattMitVortrag("1200", jahr(2026));
    expect(blatt).toMatchObject({ eroeffnung: 520_000, saldo: 530_000 });
    expect(blatt.zeilen.map((z) => z.saldo)).toEqual([530_000]);
    expect(await buchhaltung.kontenblattMitVortrag("0630", jahr(2026))).toMatchObject({ kontenrahmen: "SKR03", eroeffnung: -150_000, zeilen: [] });
  });

  it("nimmt auch einen überzogenen Anfangsbestand und zählt ihn nicht doppelt, wenn er gebucht ist", async () => {
    await bankkonto(-12_345, "2025-03-14");
    expect((await buchhaltung.saldenlisteMitVortrag({ from: "2025-01-01", to: "2025-03-01" })).length).toBe(0);
    expect((await salden(2025)).get("1200")).toMatchObject({ eroeffnung: -12_345 });
    await buche("2025-03-15", "9000", "1200", 12_345);
    const gebucht = await salden(2025);
    expect(gebucht.get("1200")).toMatchObject({ eroeffnung: 0, saldo: -12_345 });
  });

  it("nimmt den Anfangssaldo eines älteren FinTS-Abrufs am Tag seines ersten Umsatzes, nicht am angefragten (#4348)", async () => {
    const [konto] = await sql`insert into bank_accounts (name, purpose, iban) values ('Girokonto', 'geschaeft', 'DE89370400440532013000') returning id`;
    const auszug = async (format: string, von: string, bis: string, anfang: number | null, umsaetze: [string, number][]) => {
      const [i] =
        await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, opening_balance, closing_balance, added, skipped)
        values (${konto!.id}, ${format}, ${crypto.randomUUID()}, ${format}, ${von}, ${bis}, ${anfang},
          ${anfang === null ? null : umsaetze.reduce((s, [, betrag]) => s + betrag, anfang)}, ${umsaetze.length}, 0) returning id`;
      for (const [tag, betrag] of umsaetze)
        await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, dedup_hash)
          values (${konto!.id}, ${i!.id}, ${tag}, ${betrag}, ${crypto.randomUUID()})`;
    };
    // Angefragt ab 01.01., geliefert ab 02.10.; was davor war, kam als Datei nach
    await auszug("fints", "2025-01-01", "2025-12-31", 300_000, [["2025-10-02", 5_000]]);
    // Solange nichts davor bekannt ist, zählt der Saldo ab dem angefragten Tag
    const fruehjahr = await buchhaltung.saldenlisteMitVortrag({ from: "2025-01-01", to: "2025-04-01" });
    expect(fruehjahr.find((r) => r.account === "1200")).toMatchObject({ eroeffnung: 300_000 });
    await auszug("dkb-csv", "2025-02-01", "2025-06-30", null, [
      ["2025-02-10", 300_000],
      ["2025-06-15", -100_000],
    ]);
    expect((await salden(2025)).get("1200")).toMatchObject({ eroeffnung: 100_000, vortrag: 100_000 });
  });

  it("zählt einen im alten Kontenrahmen gebuchten Anfangsbestand auch nach dem Wechsel nur einmal", async () => {
    await bankkonto(500_000, "2024-12-31");
    await buche("2025-01-01", "1200", "9000", 500_000);
    await buche("2025-05-02", "1200", "8200", 70_000);
    await auswertungen.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {} }, "2026-01-02");
    expect((await salden(2025)).get("1200")).toMatchObject({ eroeffnung: 0, saldo: 570_000 });
    expect((await salden(2026)).get("1800")).toMatchObject({ kontenrahmen: "SKR04", eroeffnung: 570_000, saldo: 570_000 });
  });

  it("bucht die AfA einer älteren Anlage nach dem Wechsel auf ihr Konto im neuen Kontenrahmen und nimmt ihren Verkauf an", async () => {
    const { id } = await buchhaltung.createAsset(actor, {
      ...{ name: "Drehbank", kind: "sonstiges", method: "linear", acquisitionDate: "2024-01-10", cost: 3_600_000, usefulLifeMonths: 72 },
      ...{ openingDate: "2025-01-01", openingBookValue: 3_000_000, disposalDate: null, note: "" },
    });
    await buchhaltung.bookDepreciation(actor, 2025, "2026-01-02");
    expect((await salden(2025)).get("0490")).toMatchObject({ kontenrahmen: "SKR03", saldo: 2_400_000 });
    await auswertungen.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {} }, "2026-01-02");
    await buchhaltung.updateAsset(actor, id, { name: "Drehbank", disposalDate: "2027-06-30" });
    await buchhaltung.bookDepreciation(actor, 2026, "2026-12-31");
    const neu = await salden(2026);
    expect(neu.get("0690")).toMatchObject({ kontenrahmen: "SKR04", eroeffnung: 2_400_000, haben: 600_000, saldo: 1_800_000 });
    expect(neu.has("0490")).toBe(false);
  });

  it("wechselt erst, wenn die Bankumsätze des alten Jahres gebucht sind", async () => {
    await bankkonto(0, "2024-12-31");
    await sql`with i as (insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
        select id, 'a.csv', ${"a".repeat(64)}, 'swan', 1, 0 from bank_accounts returning id, bank_account_id)
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash)
        select bank_account_id, id, '2025-12-30', -4500, 'Papierladen', 'Büromaterial', 'dez' from i`;
    const { sperre } = await auswertungen.kontenrahmenVorschau("2026-01-02");
    expect(sperre).toContain("Im Jahr 2025 ist noch nicht alles gebucht (ein offener Bankumsatz)");
    await expect(auswertungen.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {} }, "2026-01-02")).rejects.toThrow("ein offener Bankumsatz");
    await sql`update bank_accounts set openbuch_buchhaltung_ab = '2026-01-01'`;
    expect((await auswertungen.kontenrahmenVorschau("2026-01-02")).sperre).toBeNull();
  });

  it("wechselt zum Jahreswechsel: eigene Konten, Regeln und Vorträge ziehen um, alte Jahre bleiben", async () => {
    await buche("2025-05-02", "1200", "8200", 70_000);
    const telefon = await eigene.createOwnAccount(actor, { account: "4921", name: "Mobilfunk", parentCategory: "telefon" });
    await sql`insert into openbuch_bank_regeln (name, richtung, gegenpartei, art, kategorie, steuersatz, own_account_id)
      values ('Mobilfunk', 'ausgang', 'Funknetz', 'kategorie', 'telefon', 1900, ${telefon})`;

    await sql`insert into openbuch_dauereinnahmen (angaben, recurrence, anchor_day, next_date)
      values (${JSON.stringify({ wofuer: "Untermiete", ownAccountId: telefon })}::jsonb, 'P1M', 1, '2026-02-01'), (${JSON.stringify({ wofuer: "Zuschuss", ownAccountId: null })}::jsonb, 'P1M', 1, '2026-02-01')`;

    expect((await auswertungen.kontenrahmenVorschau("2025-12-01")).sperre).toContain("schon Buchungen");
    const vorschau = await auswertungen.kontenrahmenVorschau("2026-01-02");
    expect(vorschau).toMatchObject({ von: "SKR03", nach: "SKR04", sperre: null, ab: "2026-01-01", bilanz: false, bestaende: [] });
    expect(vorschau.konten.map((k) => [k.account, k.neu])).toEqual([
      ["1200", "1800"],
      ["8200", "4200"],
    ]);
    const [mobil] = vorschau.eigene;
    expect(mobil).toMatchObject({ account: "4921", eltern: "Telefon", gegenstueck: null });

    await expect(auswertungen.wechsleKontenrahmen(actor, { von: "SKR03", nummern: { [telefon]: "1200" } }, "2026-01-02")).rejects.toThrow("Mobilfunk");
    await auswertungen.wechsleKontenrahmen(actor, { von: "SKR03", nummern: {} }, "2026-01-02");
    const [regel] = await sql`select o.account, o.kontenrahmen from openbuch_bank_regeln r join own_accounts o on o.id = r.own_account_id`;
    expect(regel).toMatchObject({ account: mobil!.vorschlag, kontenrahmen: "SKR04" });
    const dauer =
      await sql`select o.kontenrahmen from openbuch_dauereinnahmen d left join own_accounts o on o.id::text = d.angaben ->> 'ownAccountId' order by 1`;
    expect(dauer.map((d) => d.kontenrahmen)).toEqual(["SKR04", null]);

    // Die Bank steht im neuen Jahr auf 1800, 2025 bleibt gebucht, wie es war, und lässt sich in den neuen Nummern zeigen
    expect((await salden(2026)).get("1800")).toMatchObject({ kontenrahmen: "SKR04", eroeffnung: 70_000 });
    const alt = await buchhaltung.saldenlisteMitVortrag(jahr(2025));
    expect(alt.map((r) => [r.kontenrahmen, r.account])).toEqual([
      ["SKR03", "1200"],
      ["SKR03", "8200"],
    ]);
    const heutige = await buchhaltung.inHeutigenNummern(alt, "SKR04");
    expect(heutige.map((r) => [r.account, r.gebucht])).toEqual([
      ["1800", "1200"],
      ["4200", "8200"],
    ]);

    // Zurück: Das Gegenstück gibt es schon, die Regel zeigt wieder auf das alte Konto
    await auswertungen.wechsleKontenrahmen(actor, { von: "SKR04", nummern: {} }, "2026-01-02");
    const [zurueck] = await sql`select own_account_id from openbuch_bank_regeln`;
    expect(zurueck!.own_account_id).toBe(telefon);
  });
});
