import { EXPENSE_CATEGORIES, WEITERE_KATEGORIEN, type ExpenseCategory } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { dkbCsv } from "../bank/test-kontoauszug.ts";

/*
 * Die weiteren Ausgabenkategorien (packages/core/src/kategorien/weitere.ts) auf einem Beleg und die Förderung aus der Bank:
 * Konto in SKR03 und SKR04, Vorsteuer, EÜR und Zeile der Anlage EÜR 2026. Beträge erfunden.
 */

const NEU = Object.keys(WEITERE_KATEGORIEN) as (keyof typeof WEITERE_KATEGORIEN)[];

describe.skipIf(!testDatabaseUrl)("Weitere Kategorien (Postgres)", () => {
  let documents: typeof import("./documents.ts");
  let bank: typeof import("../bank/index.ts");
  let figures: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let jahr: typeof import("../jahreserklaerung/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    bank = await import("../bank/index.ts");
    figures = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    jahr = await import("../jahreserklaerung/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate seals, audit_log, audit_chain, document_cancellations, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, vat_returns, year_closings, company cascade`;
  });

  const firma = (kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", rechtsform = "einzelunternehmen", ku = false) => sql`
    insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, einkunftsart, taetigkeit, rechtsform, kleinunternehmer)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung},
            ${kontenrahmen}, 'gewerbe', 'Tischlerei', ${rechtsform}, ${ku})`;

  const salden = async () =>
    Object.fromEntries(
      (
        await sql<
          { account: string; saldo: number }[]
        >`select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0`
      ).map((z) => [z.account, z.saldo]),
    );

  /** Ein privat bezahlter Beleg mit je einer Position über 100 € netto */
  async function beleg(kategorien: readonly ExpenseCategory[]) {
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 7, 31, 2]),
      filename: "beleg.jpg",
    });
    const net = kategorien.length * 100_00;
    await documents.updateDocument(actor, id, {
      supplierName: "Lieferant GmbH",
      supplierUstId: "",
      invoiceNumber: "R-1",
      documentDate: "2026-06-10",
      dueDate: null,
      payment: "privat",
      note: "",
      reverseCharge: null,
      asset: null,
      amounts: [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }],
      positions: kategorien.map((category) => ({ category, taxRate: 1900, net: 100_00, ownAccountId: null, kost1Id: null, kost2Id: null, parentId: null })),
    } as never);
    await documents.bookDocument(actor, id);
  }

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s, %s: Aufwandskonto, Vorsteuer, EÜR und Anlage EÜR", async (kr, versteuerung) => {
    await firma(kr, versteuerung);
    await beleg(NEU);
    const konten = await salden();
    for (const kategorie of NEU) expect(konten[EXPENSE_CATEGORIES[kategorie][kr]], kategorie).toBe(100_00);
    expect((await figures.computeVatFigures({ year: 2026, month: 6 })).kz66).toBe(NEU.length * 19_00);

    const euer = await reports.euerForYear(2026);
    // Reisekosten der Mitarbeiter stehen auf einem Konto der Lohnbuchung und mit ihr in der Zeile Personal
    expect(euer.ausgaben.find((z) => z.key === "personal")?.amount).toBe(100_00);
    // Die eigene Verpflegung mindert den Gewinn nicht, die Vorsteuer darauf schon die Umsatzsteuer (§ 4 Abs. 5 Satz 1 Nr. 5 EStG)
    for (const kategorie of NEU.filter((k) => k !== "reiseMitarbeiter")) {
      expect(euer.ausgaben.find((z) => z.key === `ausgabe:${kategorie}`)?.amount, kategorie).toBe(kategorie === "eigeneVerpflegung" ? undefined : 100_00);
    }
    const anlage = await jahr.euerYear(2026);
    expect(anlage.figures).toMatchObject({
      miete: 100_00, // Nebenkosten an den Vermieter
      raumkosten: 500_00, // Heizung, Strom, Reinigung, Instandhaltung, Sonstiges: Zeile 41
      reisekosten: 100_00,
      personal: 200_00, // Reisen und freiwillige Leistungen für Mitarbeiter
      waren: 100_00,
      kfzLeasing: 100_00,
      mieteLeasing: 100_00, // Fahrräder sind keine Kraftfahrzeuge
      uebrige: 300_00, // Werkzeuge, Provisionen, Aufmerksamkeiten
    });
    expect(anlage.gewinn).toBe(euer.gewinn);
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  async function foerderung(kategorie: string) {
    if ((await sql`select id from bank_transactions`).length === 0)
      await bank.importStatement(actor, dkbCsv([["10.06.26", "Förderbank", "Zuschuss Hobelmaschine", "5.000,00"]]), null);
    const [umsatz] = await sql<{ id: string }[]>`select id from bank_transactions where amount = 500000`;
    await bank.allocate(actor, { kind: "kategorie", transactionId: umsatz!.id, amount: 5_000_00, kategorie: { kategorie, steuersatz: 0 } });
  }

  it.each([
    ["SKR03", "soll", false, "2743", "steuerfrei"],
    ["SKR04", "ist", true, "4975", "kleinunternehmer"],
  ] as const)("%s, %s, Kleinunternehmer %s: Investitionszuschuss auf %s, in der EÜR ohne Umsatzsteuer", async (kr, versteuerung, ku, konto, feld) => {
    await firma(kr, versteuerung, "einzelunternehmen", ku);
    await foerderung("investitionszuschuss");
    expect((await salden())[konto]).toBe(-5_000_00);
    expect(await figures.computeVatFigures({ year: 2026, month: 6 })).toMatchObject({ kz81: 0, kz45: 0, kz48: 0, kz48Kleinunternehmer: 0 });
    expect((await jahr.euerYear(2026)).figures[feld]).toBe(5_000_00);
  });

  // Vordruck Anlage EÜR 2025: in den Betriebseinnahmen „einschließlich steuerfreier Betriebseinnahmen“, Zeile 79 (Kz 241) zieht sie ab
  it.each([
    ["SKR03", "soll", false, "2744", "steuerfrei"],
    ["SKR04", "ist", true, "4980", "kleinunternehmer"],
    ["SKR04", "soll", false, "4980", "steuerfrei"],
    ["SKR03", "ist", true, "2744", "kleinunternehmer"],
  ] as const)("%s, %s, Kleinunternehmer %s: Investitionszulage auf %s, Einnahme der EÜR und wieder abgezogen", async (kr, versteuerung, ku, konto, feld) => {
    await firma(kr, versteuerung, "einzelunternehmen", ku);
    await foerderung("investitionszulage");
    expect((await salden())[konto]).toBe(-5_000_00);
    expect(await figures.computeVatFigures({ year: 2026, month: 6 })).toMatchObject({ kz81: 0, kz45: 0, kz48: 0, kz48Kleinunternehmer: 0 });
    // Der Überschuss zählt das Geld, der steuerliche Gewinn nicht
    const euer = await reports.euerForYear(2026);
    expect(euer.gewinn).toBe(5_000_00);
    expect(euer.einnahmen).toContainEqual(expect.objectContaining({ key: "investitionszulage", amount: 5_000_00, note: expect.stringContaining("wieder ab") }));
    const anlage = await jahr.euerYear(2026);
    expect(anlage.figures[feld]).toBe(5_000_00);
    expect(anlage).toMatchObject({ einnahmen: 5_000_00, gewinn: 0, figures: { steuerfreieEinnahmen: 5_000_00 } });
    expect(abgleich.abweichungen((await abgleich.euerAbgleich(2026)).zeilen)).toEqual([]);
  });

  it("GmbH: Investitionszulage auf 4980; Körperschaft- und Gewerbesteuererklärung sind gesperrt", async () => {
    await firma("SKR04", "soll", "gmbh");
    await foerderung("investitionszulage");
    expect((await salden())["4980"]).toBe(-5_000_00);
    const erklaerungen = await jahr.kapgErklaerungen(2026, "2027-02-01");
    for (const form of ["kst", "gewst"] as const) {
      expect(erklaerungen?.[form].issues).toContainEqual({ tone: "fehler", text: expect.stringMatching(/steuerfreie Zulagen über 5\.000,00/) });
    }
  });
});
