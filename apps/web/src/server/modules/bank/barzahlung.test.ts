import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Bar über 10.000 € gezahlt (§ 4 Abs. 5 Satz 1 Nr. 14 EStG, BGBl. 2026 I Nr. 408): Hinweis, Umbuchung am Beleg und ihre Wirkung bis zur
 * Anlage EÜR und zur Körperschaftsteuer. Material 12.000,00 € netto, 2.280,00 € Vorsteuer, wenn nichts anderes dasteht.
 */

const HEUTE = "2028-03-01";

describe.skipIf(!testDatabaseUrl)("Barzahlung über 10.000 € (Postgres)", () => {
  let belege: typeof import("../belege/index.ts");
  let bank: typeof import("./index.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let annual: typeof import("../jahreserklaerung/annual.ts");
  let kst: typeof import("../koerperschaft/koerperschaft.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let ebilanz: typeof import("../jahreserklaerung/ebilanz.ts");
  let sql: postgres.Sql;
  let nummer = 0;
  const actor = "test-user";

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${HEUTE}T10:00:00Z`) });
    sql = await setupTestDb();
    belege = await import("../belege/index.ts");
    bank = await import("./index.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    annual = await import("../jahreserklaerung/annual.ts");
    kst = await import("../koerperschaft/koerperschaft.ts");
    stammdaten = await import("../stammdaten/index.ts");
    ebilanz = await import("../jahreserklaerung/ebilanz.ts");
  }, 30_000);

  afterAll(async () => {
    vi.useRealTimers();
    await sql?.end();
  });

  beforeEach(() => firma());

  async function firma(kontenrahmen = "SKR03", versteuerung = "soll", rechtsform = "einzelunternehmen") {
    await leeren(sql)`truncate openbuch_barzahlung_umbuchungen, openbuch_belegzahlungen, vat_returns, allocations, cash_entries, journal_lines, journal_entries,
      document_cancellations, document_splits, document_amounts, documents, corporate_tax_inputs, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen}, false, ${rechtsform})`;
    await bank.createCashEntry(actor, { kind: "abhebung", date: "2026-05-01", amount: 9_000_000, text: "Bargeld" }, HEUTE);
  }

  async function beleg(net = 1_200_000, { category = "rohstoffe", documentDate = "2027-08-02", payment = "bank" } = {}) {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 1, 2, ++nummer]);
    const { id } = await belege.uploadDocument(actor, { bytes, filename: `rechnung-${nummer}.jpg` });
    const kopf = { supplierName: "Holz Huber", supplierUstId: "", invoiceNumber: `HH-${nummer}`, documentDate, dueDate: null, category, payment, note: "" };
    const amounts = [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }];
    const asset = category === "anlage" ? { name: "Hobelmaschine", kind: "sonstiges", method: "linear", usefulLifeMonths: 96 } : null;
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({ ...kopf, privateShare: 0, reverseCharge: null, currency: "EUR", exchangeRate: null, asset, amounts, vorsteuerAnteil: 10_000 } as never),
    );
    await belege.bookDocument(actor, id);
    return id;
  }

  const zahle = (documentId: string, date: string, amount: number, offen: number, weg = "kasse") =>
    bank.erfasseBelegzahlung(actor, { documentId, weg, date, amount, offen } as never, HEUTE);
  const hinweise = async () =>
    (await bank.cashBook({ von: "2026-01-01", bis: "2028-12-31" })).entries.flatMap((e) => (e.bargeldHinweis ? [e.bargeldHinweis] : []));
  const umgebucht = () =>
    sql`select e.date::text, l.account, (l.debit - l.credit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = 'manuell' order by e.date, l.debit desc`;
  const ohneAbweichung = async (jahr: number) => expect((await abgleich.euerAbgleich(jahr)).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);

  it.each([
    ["SKR03", "ist", "4652", "3000"],
    ["SKR04", "soll", "6642", "5100"],
  ] as const)(
    "Einzelunternehmen, %s, %s: Vorsteuer ja, Gewinn nein, Anlage EÜR in der Spalte „nicht abziehbar“",
    async (rahmen, versteuerung, ziel, material) => {
      await firma(rahmen, versteuerung);
      const id = await beleg();
      await zahle(id, "2027-08-02", 1_428_000, 1_428_000);
      expect((await reports.euerForYear(2027)).barzahlungNichtAbziehbar).toBe(0);
      expect(await bank.barzahlungAmBeleg(id)).toMatchObject({ betrag: 1_200_000, umgebucht: 0, hinweis: expect.stringContaining("mindert den Gewinn nicht") });
      expect(await hinweise()).toHaveLength(1);

      await bank.bucheBarzahlungUm(actor, id);
      expect(await umgebucht()).toEqual([
        { date: "2027-08-02", account: ziel, saldo: 1_200_000 },
        { date: "2027-08-02", account: material, saldo: -1_200_000 },
      ]);
      expect((await vat.computeVatFigures({ year: 2027, month: 8 })).kz66).toBe(228_000);
      const euer = await reports.euerForYear(2027);
      expect(euer).toMatchObject({ barzahlungNichtAbziehbar: 1_200_000, totalAusgaben: 228_000, gewinn: -228_000 });
      await ohneAbweichung(2027);
      // Sonstige beschränkt abziehbare Betriebsausgaben, nicht abziehbar (E6004301), dieselbe Zeile wie die Gewerbesteuer
      expect((await annual.euerYear(2027)).figures.gewerbesteuerNichtAbziehbar).toBe(1_200_000);
      // Erledigt: kein Hinweis mehr im Kassenbuch, der Beleg nennt den Stand
      expect(await hinweise()).toEqual([]);
      expect(await bank.barzahlungAmBeleg(id)).toMatchObject({ betrag: 1_200_000, umgebucht: 1_200_000 });

      await bank.hebeBarzahlungUmbuchungAuf(actor, id);
      expect(await reports.euerForYear(2027)).toMatchObject({ barzahlungNichtAbziehbar: 0, gewinn: -1_428_000 });
      expect(await hinweise()).toHaveLength(1);
    },
  );

  it("teils bar, teils anders bezahlt: nur der bar gezahlte Teil fällt weg, im Jahr der Barzahlung", async () => {
    const id = await beleg(3_000_000);
    await zahle(id, "2027-12-20", 1_428_000, 3_570_000);
    await bank.bucheBarzahlungUm(actor, id);
    await zahle(id, "2028-01-15", 2_142_000, 2_142_000, "privat");
    expect(await reports.euerForYear(2027)).toMatchObject({ barzahlungNichtAbziehbar: 1_200_000, totalAusgaben: 228_000 });
    expect(await reports.euerForYear(2028)).toMatchObject({ barzahlungNichtAbziehbar: 0, totalAusgaben: 1_800_000 + 342_000 });
    await ohneAbweichung(2027);
    await ohneAbweichung(2028);
  });

  it("zählt Teilzahlungen auf denselben Beleg zusammen und bucht jede an ihrem Tag um", async () => {
    const id = await beleg(1_200_000, { documentDate: "2027-07-01" });
    await zahle(id, "2027-07-09", 238_000, 1_428_000);
    await zahle(id, "2027-08-02", 595_000, 1_190_000);
    expect(await hinweise()).toEqual([]);
    expect(await bank.barzahlungAmBeleg(id)).toBeNull();
    // Vor der letzten Zahlung weiß die Kasse, was schon bar bezahlt ist
    expect((await bank.barBezahlbareBelege()).find((b) => b.id === id)).toMatchObject({
      anlage: false,
      bar: expect.arrayContaining([
        { datum: "2027-07-09", betrag: 238_000 },
        { datum: "2027-08-02", betrag: 595_000 },
      ]),
    });
    await zahle(id, "2027-09-01", 595_000, 595_000);
    expect(await hinweise()).toHaveLength(1);
    await bank.bucheBarzahlungUm(actor, id);
    // Die Zahlung vom 9. Juli bleibt abziehbar
    expect((await umgebucht()).filter((z) => z.account === "4652").map((z) => [z.date, z.saldo])).toEqual([
      ["2027-08-02", 500_000],
      ["2027-09-01", 500_000],
    ]);
    expect((await reports.euerForYear(2027)).ausgaben.find((z) => z.key === "ausgabe:rohstoffe")?.amount).toBe(200_000);
  });

  it("nimmt privat Gezahltes nur mit, wenn es bestätigt bar war", async () => {
    const id = await beleg(3_000_000);
    await zahle(id, "2027-08-02", 1_190_000, 3_570_000);
    await zahle(id, "2027-08-20", 1_190_000, 2_380_000, "privat");
    expect(await bank.barzahlungAmBeleg(id)).toMatchObject({ betrag: 1_000_000, mitPrivat: 2_000_000, umgebucht: 0 });
    await bank.bucheBarzahlungUm(actor, id);
    expect((await reports.euerForYear(2027)).barzahlungNichtAbziehbar).toBe(1_000_000);
    await bank.bucheBarzahlungUm(actor, id, true);
    expect(await reports.euerForYear(2027)).toMatchObject({ barzahlungNichtAbziehbar: 2_000_000, totalAusgaben: 380_000 });
    await ohneAbweichung(2027);

    const ausgelegt = await beleg(1_200_000, { payment: "privat" });
    expect(await bank.barzahlungAmBeleg(ausgelegt)).toMatchObject({
      betrag: 0,
      mitPrivat: 1_200_000,
      hinweis: expect.stringMatching(/^Nur wenn du privat bar gezahlt hast/),
    });
    await expect(bank.bucheBarzahlungUm(actor, ausgelegt)).rejects.toThrow("nicht mehr als 10.000 € bar gezahlt");
    await bank.bucheBarzahlungUm(actor, ausgelegt, true);
    expect((await reports.euerForYear(2027)).barzahlungNichtAbziehbar).toBe(3_200_000);
  });

  it("weist nach der Umbuchung auf eine weitere Barzahlung hin und bucht dann auch sie um", async () => {
    const id = await beleg(3_000_000);
    await zahle(id, "2027-08-02", 1_428_000, 3_570_000);
    await bank.bucheBarzahlungUm(actor, id);
    expect(await hinweise()).toEqual([]);
    await zahle(id, "2027-09-01", 119_000, 2_142_000);
    expect(await hinweise()).toHaveLength(1);
    expect(await bank.barzahlungAmBeleg(id)).toMatchObject({ betrag: 1_300_000, umgebucht: 1_200_000 });
    await bank.bucheBarzahlungUm(actor, id);
    expect((await reports.euerForYear(2027)).barzahlungNichtAbziehbar).toBe(1_300_000);
    expect(await hinweise()).toEqual([]);
  });

  it("geht mit dem Storno der Zahlung zurück; danach lässt sich der Beleg stornieren", async () => {
    const id = await beleg();
    const { id: zahlung } = await zahle(id, "2027-08-02", 1_428_000, 1_428_000);
    await bank.bucheBarzahlungUm(actor, id);
    await bank.storniereBelegzahlung(actor, zahlung, HEUTE);
    expect((await umgebucht()).reduce((s, z) => s + (z.account === "4652" ? z.saldo : 0), 0)).toBe(0);
    expect(await reports.euerForYear(2028)).toMatchObject({ barzahlungNichtAbziehbar: -1_200_000, gewinn: 228_000 });
    expect(await bank.barzahlungAmBeleg(id)).toBeNull();
    await belege.cancelDocument(actor, id, { reason: "", allocationIds: [] } as never, HEUTE);
  });

  it("gleich bar gebuchter Beleg: umbuchen und mit dem Beleg stornieren", async () => {
    const id = await beleg(1_200_000, { payment: "kasse" });
    await bank.bucheBarzahlungUm(actor, id);
    expect(await reports.euerForYear(2027)).toMatchObject({ barzahlungNichtAbziehbar: 1_200_000, gewinn: -228_000 });
    await belege.cancelDocument(actor, id, { reason: "", allocationIds: [] } as never, HEUTE);
    expect((await umgebucht()).reduce((s, z) => s + (z.account === "4652" ? z.saldo : 0), 0)).toBe(0);
    await ohneAbweichung(2028);
  });

  it("lehnt ab, was die Regel nicht trifft: vor dem 10. Juli 2027 bar oder gar nicht bar bezahlt", async () => {
    const alt = await beleg(1_200_000, { documentDate: "2026-05-04" });
    await expect(bank.bucheBarzahlungUm(actor, alt)).rejects.toThrow("nicht mehr als 10.000 € bar gezahlt");
    await zahle(alt, "2027-07-09", 1_428_000, 1_428_000);
    await expect(bank.bucheBarzahlungUm(actor, alt)).rejects.toThrow("nicht mehr als 10.000 € bar gezahlt");
    expect(await bank.barzahlungAmBeleg(alt)).toBeNull();
    expect(await hinweise()).toEqual([expect.stringMatching(/^Ab dem 10\. Juli 2027/)]);
  });

  it("lässt eine Maschine eine Anlage bleiben und nennt bei einer Erstattung keinen Abzug", async () => {
    const maschine = await beleg(1_200_000, { category: "anlage" });
    await zahle(maschine, "2027-08-02", 1_428_000, 1_428_000);
    expect(await bank.barzahlungAmBeleg(maschine)).toMatchObject({ betrag: 0, hinweis: expect.stringContaining("bleibt eine Anlage") });
    await expect(bank.bucheBarzahlungUm(actor, maschine)).rejects.toThrow("Anlagen bleiben Anlagen");
    await beleg(-1_200_000, { payment: "kasse" });
    const [anlage, erstattung] = await hinweise();
    expect(anlage).toContain("bleibt eine Anlage");
    expect(erstattung).toMatch(/^Über 10\.000 € darfst du/);
    expect(erstattung).not.toContain("Gewinn");
  });

  it("GmbH: Hinzurechnung bei der Körperschaftsteuer und nicht abziehbar in der E-Bilanz", async () => {
    await firma("SKR04", "soll", "gmbh");
    const id = await beleg();
    await zahle(id, "2027-08-02", 1_428_000, 1_428_000);
    await bank.bucheBarzahlungUm(actor, id);
    await kst.saveKapgAngaben(actor, 2027, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
    const steuern = (await kst.kapgSteuernJahr(2027))!.steuern!;
    expect(steuern.hinzurechnungen.find((z) => z.gk === "sonstige" && z.text.startsWith("Nicht abziehbare"))?.betrag).toBe(1_200_000);
    const { daten } = await ebilanz.ebilanzDaten(2027, await stammdaten.loadCompany());
    expect(daten.werte["is.netIncome.regular.operatingTC.otherCost.limitedDeductible.other.miscellaneous.nonDeductible"]).toBe(1_200_000);
    expect((await reports.euerForYear(2027)).barzahlungNichtAbziehbar).toBe(1_200_000);
  });
});
