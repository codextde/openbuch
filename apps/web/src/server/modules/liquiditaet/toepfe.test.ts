import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { ACTOR, dkbCsv, firma, kunde } from "./test-liquiditaet.ts";
import type { TopfEingabe } from "./toepfe.ts";

const HEUTE = "2026-11-20";

describe.skipIf(!testDatabaseUrl)("Töpfe (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let toepfe: typeof import("./toepfe.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    invoices = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    toepfe = await import("./toepfe.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await sql`delete from openbuch_toepfe`;
  });

  const lauf = { nr: 0 };
  async function umsatz(tag: string, name: string, cent: number): Promise<string> {
    lauf.nr += 1;
    const zweck = `Umsatz ${lauf.nr}`;
    await bank.importStatement(ACTOR, dkbCsv([[tag, name, zweck, (cent / 100).toFixed(2).replace(".", ",")]], `t-${lauf.nr}.csv`), null);
    const [tx] = await sql<{ id: string }[]>`select id from bank_transactions where purpose = ${zweck}`;
    return tx!.id;
  }
  const vorgabe: TopfEingabe = {
    ...{ id: null, name: "Umsatzsteuer", ziel: null, kontoId: null, ab: "2026-11-01", art: "umsatzsteuer", satz: null, betrag: null },
    ...{ konten: [], kontakte: [], arten: [], aktiv: true },
  };
  const anlegen = (teil: Partial<TopfEingabe> = {}, heute = HEUTE) => toepfe.topfSpeichern(ACTOR, { ...vorgabe, ...teil } as TopfEingabe, heute);
  const stand = async () => Object.fromEntries((await toepfe.topfBericht(HEUTE)).toepfe.map((t) => [t.name, t.stand]));

  it("rechnet mit der Zuordnung nach: erst offen, dann Rechnung mit genauer Steuer, dann Rücklastschrift", async () => {
    const contactId = await kunde(stammdaten);
    await anlegen();
    await anlegen({ name: "Gewinnsteuern", art: "netto", satz: 3_000 as TopfEingabe["satz"] });
    const entwurf = await invoices.createDraft(ACTOR, {
      ...{ contactId, issueDate: "2026-11-02", serviceFrom: null, serviceTo: null, paymentTermDays: 14, format: "zugferd", note: "" },
      lines: [
        { description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice: 100_000, taxRate: 1900 as const },
        { description: "Buch", quantity: 1000, unit: "Stk." as const, unitPrice: 20_000, taxRate: 700 as const },
      ],
    });
    const { id: invoiceId, gross } = await invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand);
    const transactionId = await umsatz("10.11.26", "Unbekannt AG", gross);
    // Solange nichts zugeordnet ist, kennt OpenBuch die Steuer nicht und rechnet vom ganzen Betrag
    expect(await stand()).toEqual({ Umsatzsteuer: 0, Gewinnsteuern: 42_120 });
    await bank.allocate(ACTOR, { kind: "invoice", transactionId, invoiceId, amount: gross });
    expect(await stand()).toEqual({ Umsatzsteuer: 20_400, Gewinnsteuern: 36_000 });
    expect((await toepfe.topfBericht(HEUTE)).toepfe[0]!.verlauf).toMatchObject([{ betrag: 20_400, text: "Unbekannt AG", datum: "2026-11-10" }]);
  });

  it("lässt Steuererstattung, Privateinlage und Umbuchung aus, auch vor dem Zuordnen", async () => {
    await anlegen({ name: "Alles", art: "prozent", satz: 1_000 as TopfEingabe["satz"] });
    await umsatz("03.11.26", "Finanzamt Regensburg", 50_000);
    expect(await stand()).toEqual({ Alles: 0 });
    const einlage = await umsatz("04.11.26", "Max Muster", 100_000);
    expect(await stand()).toEqual({ Alles: 10_000 });
    await bank.allocate(ACTOR, { kind: "privat", transactionId: einlage, amount: 100_000 });
    expect(await stand()).toEqual({ Alles: 0 });
    const kategorie = await umsatz("05.11.26", "Laufkundschaft", 11_900);
    await bank.allocate(ACTOR, { kind: "kategorie", transactionId: kategorie, amount: 11_900, kategorie: { kategorie: "erloese", steuersatz: 1900 } });
    expect(await stand()).toEqual({ Alles: 1_190 });
    await anlegen({ name: "Nur Rechnungen", art: "prozent", satz: 1_000 as TopfEingabe["satz"], arten: ["rechnung"] });
    expect(await stand()).toEqual({ Alles: 1_190, "Nur Rechnungen": 0 });
  });

  it("zählt einen Verkauf über einen Zahlungsdienstleister nur auf dessen Konto, die Auszahlung auf die Bank nicht noch einmal", async () => {
    await anlegen({ name: "Alles", art: "prozent", satz: 1_000 as TopfEingabe["satz"] });
    await umsatz("02.11.26", "Mollie B.V.", 50_000);
    await umsatz("06.11.26", "Mollie B.V.", 97_500);
    // Ohne eigenes Konto für Mollie sind die Auszahlungen alles, was OpenBuch von den Verkäufen sieht
    expect(await stand()).toEqual({ Alles: 14_750 });
    await sql`with k as (insert into bank_accounts (name, purpose, provider) values ('Mollie', 'zahlungsdienstleister', 'mollie') returning id),
        i as (insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) select id, 'm.csv', ${"1".repeat(64)}, 'swan', 3, 0 from k returning id, bank_account_id)
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, purpose, dedup_hash)
        select bank_account_id, id, tag::date, betrag, name, zweck, zweck from i,
          (values ('2026-11-04', 100000, 'Kundin', 'Zahlung tr_1'), ('2026-11-04', -2500, 'Mollie', 'Gebühr'), ('2026-11-05', -97500, 'Mollie', 'Auszahlung')) as z(tag, betrag, name, zweck)`;
    // Die Auszahlung vom 2. liegt vor dem ersten Umsatz auf dem Konto von Mollie und zählt weiter
    expect(await stand()).toEqual({ Alles: 15_000 });
  });

  it("erkennt Umbuchungen von einem eigenen Konto auch unter seiner früheren IBAN", async () => {
    await anlegen({ name: "Alles", art: "prozent", satz: 1_000 as TopfEingabe["satz"] });
    // Alle Umsätze aus dkbCsv nennen dieselbe IBAN der Gegenseite
    await umsatz("05.11.26", "Testfirma", 100_000);
    expect(await stand()).toEqual({ Alles: 10_000 });
    const [{ iban }] = (await sql`select counterparty_iban as iban from bank_transactions`) as unknown as [{ iban: string }];
    await sql`with k as (insert into bank_accounts (name, purpose, iban) values ('Zweitkonto', 'geschaeft', 'DE75512108001245126199') returning id)
      insert into openbuch_konto_ibans (bank_account_id, iban, bis) select id, ${iban}, '2026-10-31' from k`;
    expect(await stand()).toEqual({ Alles: 0 });
  });

  it("nimmt den festen Betrag einmal je Eingang und lässt ein neues Ziel Vergangenes nicht ändern", async () => {
    const contactId = await kunde(stammdaten);
    const id = await anlegen({ name: "Fest", art: "betrag", betrag: 5_000 as TopfEingabe["betrag"], ziel: 12_000 as TopfEingabe["ziel"] });
    const rechnung = async (unitPrice: number) => {
      const entwurf = await invoices.createDraft(ACTOR, {
        ...{ contactId, issueDate: "2026-11-02", serviceFrom: null, serviceTo: null, paymentTermDays: 14, format: "zugferd", note: "" },
        lines: [{ description: "Beratung", quantity: 1000, unit: "Std." as const, unitPrice, taxRate: 1900 as const }],
      });
      return invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand);
    };
    const [a, b] = [await rechnung(10_000), await rechnung(20_000)];
    const transactionId = await umsatz("10.11.26", "Nordwerk", a.gross + b.gross);
    for (const { id: invoiceId, gross } of [a, b]) await bank.allocate(ACTOR, { kind: "invoice", transactionId, invoiceId, amount: gross });
    expect(await stand()).toEqual({ Fest: 5_000 });
    await umsatz("11.11.26", "Kunde B", 50_000);
    await umsatz("12.11.26", "Kunde C", 50_000);
    expect(await stand()).toEqual({ Fest: 12_000 });
    const speichern = (ziel: number | null) =>
      toepfe.topfSpeichern(ACTOR, { ...vorgabe, id, name: "Fest", art: "betrag", betrag: 5_000, ziel } as TopfEingabe, HEUTE);
    await speichern(3_000);
    expect(await stand()).toEqual({ Fest: 12_000 });
    await speichern(null);
    expect(await stand()).toEqual({ Fest: 12_000 });
    expect((await toepfe.topfBericht(HEUTE)).toepfe[0]).toMatchObject({ ziel: null });
    await umsatz("20.11.26", "Kunde D", 50_000);
    expect(await stand()).toEqual({ Fest: 17_000 });
  });

  it("nennt das Konto ohne Stand, statt mit den übrigen zu rechnen", async () => {
    await anlegen();
    await sql`insert into bank_accounts (name, purpose, iban) values ('Girokonto', 'geschaeft', 'DE75512108001245126199'), ('Zweitkonto', 'geschaeft', 'DE02120300000000202051'), ('Rücklage', 'ruecklage', 'DE12500105170648489890')`;
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, closing_balance, added, skipped)
      select id, 'stand.xml', ${"0".repeat(64)}, 'camt', '2026-11-19', '2026-11-19', 200000, 1, 0 from bank_accounts where name = 'Girokonto'`;
    expect(await toepfe.freiesGeld(HEUTE)).toEqual({ inToepfen: 0, bestand: null, frei: null, ohneStand: ["Zweitkonto"] });
    await sql`delete from bank_accounts where name = 'Zweitkonto'`;
    expect(await toepfe.freiesGeld(HEUTE)).toEqual({ inToepfen: 0, bestand: 200_000, frei: 200_000, ohneStand: [] });
  });

  it("ändert die Regel erst ab heute, bewegt von Hand und schlägt die Überweisung vor", async () => {
    await umsatz("02.11.26", "Kunde A", 100_000);
    const id = await anlegen({ name: "Urlaub", art: "prozent", satz: 1_000 as TopfEingabe["satz"] });
    await toepfe.topfSpeichern(ACTOR, { ...vorgabe, id, name: "Urlaub", art: "prozent", satz: 5_000 as TopfEingabe["satz"] }, HEUTE);
    expect(await stand()).toEqual({ Urlaub: 10_000 });
    await umsatz("20.11.26", "Kunde B", 100_000);
    expect(await stand()).toEqual({ Urlaub: 60_000 });

    await expect(toepfe.topfBewegen(ACTOR, { topfId: id, betrag: -60_001, notiz: "" }, HEUTE)).rejects.toThrow("So viel ist nicht im Topf");
    await toepfe.topfBewegen(ACTOR, { topfId: id, betrag: -20_000, notiz: "Flug" }, HEUTE);
    // Die Dateien nennen keinen Kontostand: Dann steht auch kein freier Betrag da
    expect(await toepfe.topfBericht(HEUTE)).toMatchObject({ inToepfen: 40_000, bestand: null, frei: null });
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, closing_balance, added, skipped)
      select id, 'stand.xml', ${"0".repeat(64)}, 'camt', '2026-11-21', '2026-11-21', 200000, 1, 0 from bank_accounts limit 1`;
    expect(await toepfe.topfBericht(HEUTE)).toMatchObject({ inToepfen: 40_000, bestand: 200_000, frei: 160_000 });
    expect(await toepfe.freiesGeld(HEUTE)).toEqual({ inToepfen: 40_000, bestand: 200_000, frei: 160_000, ohneStand: [] });

    await expect(toepfe.topfUeberweisung(id)).rejects.toThrow("eigenes Konto mit IBAN");
    const [konto] = await sql<
      { id: string }[]
    >`insert into bank_accounts (name, purpose, iban) values ('Tagesgeld', 'ruecklage', 'DE75512108001245126199') returning id`;
    await toepfe.topfSpeichern(ACTOR, { ...vorgabe, id, name: "Urlaub", kontoId: konto!.id, art: "prozent", satz: 5_000 as TopfEingabe["satz"] }, HEUTE);
    expect(await toepfe.topfUeberweisung(id)).toMatchObject({ betrag: 40_000, iban: "DE75512108001245126199", zweck: "Rücklage Urlaub" });

    const { bewegungId } = (await toepfe.topfBericht(HEUTE)).toepfe[0]!.verlauf.find((v) => v.bewegungId)!;
    await toepfe.topfBewegungLoeschen(ACTOR, bewegungId!);
    expect(await stand()).toEqual({ Urlaub: 60_000 });
    await toepfe.topfLoeschen(ACTOR, id);
    expect(await toepfe.freiesGeld(HEUTE)).toBeNull();
  });

  it("lässt höchstens 20 Töpfe und keinen Namen doppelt zu", async () => {
    for (let i = 1; i <= 20; i += 1) await anlegen({ name: `Topf ${i}` });
    await expect(anlegen({ name: "Topf 21" })).rejects.toThrow("Mehr als 20");
    await sql`delete from openbuch_toepfe where name <> 'Topf 1'`;
    await expect(anlegen({ name: "topf 1" })).rejects.toThrow("gibt es schon");
  });
});
