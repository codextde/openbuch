import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "../belege/beleg-schema.ts";
import { actor, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/** Beleg auf Rechnung, später bar oder privat bezahlt, auch gemischt mit der Bank. Alle Daten sind erfunden. */
const HEUTE = "2026-12-01";
const faelle = [
  { kontenrahmen: "SKR03", versteuerung: "ist", verbindlichkeiten: "1600", kasse: "1000", privat: "1890" },
  { kontenrahmen: "SKR04", versteuerung: "soll", verbindlichkeiten: "3300", kasse: "1600", privat: "2180" },
] as const;

describe.skipIf(!testDatabaseUrl)("Beleg später bar oder privat bezahlen (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();

  /** 238,00 € mit 38,00 € Vorsteuer: halb Software, halb Bewirtung, damit Teilzahlungen Cents zu verteilen haben */
  async function beleg(angaben: Partial<DocumentInput> = {}) {
    const documents = await import("../belege/index.ts");
    u.zaehler += 1;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 90, u.zaehler % 256, Math.floor(u.zaehler / 256)]),
      filename: `bar-${u.zaehler}.jpg`,
    });
    await documents.updateDocument(actor, id, {
      supplierName: "Bürohaus Beispiel GmbH",
      supplierUstId: "",
      invoiceNumber: `B-${u.zaehler}`,
      documentDate: "2026-10-05",
      dueDate: null,
      payment: "bank",
      note: "",
      amounts: [{ taxRate: 1900, net: 20_000, tax: 3_800 }],
      positions: [
        { category: "software", taxRate: 1900, net: 10_000 },
        { category: "geldverkehr", taxRate: 1900, net: 10_000 },
      ],
      ...angaben,
    } as DocumentInput);
    await documents.bookDocument(actor, id);
    return id;
  }
  const zahle = (documentId: string, weg: "kasse" | "privat", amount: number, date: string, mehr: object = {}) =>
    u.bank.erfasseBelegzahlung(actor, { documentId, weg, amount, date, ...mehr }, HEUTE);
  const einlage = (amount: number) => u.bank.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount }, HEUTE);
  const offen = (id: string) => u.bank.openAmount(id);
  const salden = async () =>
    Object.fromEntries(
      (
        await u.sql<{ account: string; saldo: number }[]>`
          select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0`
      ).map((r) => [r.account, r.saldo]),
    );
  const kassenbuch = () =>
    u.sql<{ number: number; amount: number; kind: string }[]>`select number, amount::int as amount, kind from cash_entries order by number`;
  /** Ausgaben der EÜR; die Gegenprobe nach der DATEV-Formel muss dabei aufgehen */
  async function euer(): Promise<number> {
    const { abweichungen, euerAbgleich } = await import("./abgleich.ts");
    expect(abweichungen((await euerAbgleich(2026)).zeilen)).toEqual([]);
    return (await u.reports.euerForYear(2026)).ausgaben.reduce((s, z) => s + z.amount, 0);
  }

  describe.each(faelle)("$kontenrahmen, $versteuerung", ({ kontenrahmen, versteuerung, verbindlichkeiten, kasse, privat }) => {
    it("bezahlt bar, privat und über die Bank in Teilen: Konten, Kassenbuch und EÜR stimmen auf den Cent", async () => {
      await firma(u, { kontenrahmen, versteuerung });
      await einlage(20_000);
      const id = await beleg();
      expect(await euer()).toBe(0);
      await zahle(id, "kasse", 7_933, "2026-10-10");
      expect(await offen(id)).toBe(15_867);
      expect(await euer()).toBe(7_933);
      await zahle(id, "privat", 7_933, "2026-11-02");
      const transactionId = await umsatz(u, -7_934, "2026-11-20");
      await u.bank.allocate(actor, { kind: "document", transactionId, documentId: id, amount: -7_934 });
      expect(await offen(id)).toBe(0);
      expect(await euer()).toBe(23_800);
      const konten = await salden();
      expect(konten[verbindlichkeiten]).toBeUndefined();
      expect(konten[kasse]).toBe(20_000 - 7_933);
      expect(konten[privat]).toBe(-20_000 - 7_933);
      expect(await kassenbuch()).toEqual([
        { number: 1, amount: 20_000, kind: "einlage" },
        { number: 2, amount: -7_933, kind: "beleg" },
      ]);
      const uebersicht = await u.bank.zahlungswegAmBeleg(id, HEUTE);
      expect(uebersicht.spaeter.map((z) => [z.weg, z.date, z.amount, z.cashNumber])).toEqual([
        ["kasse", "2026-10-10", 7_933, 2],
        ["privat", "2026-11-02", 7_933, null],
      ]);
    });

    it("bucht den Rest als Skonto mit weniger Vorsteuer und nimmt beides mit dem Storno zurück", async () => {
      await firma(u, { kontenrahmen, versteuerung });
      await einlage(30_000);
      const id = await beleg();
      const { id: zahlung } = await zahle(id, "kasse", 23_324, "2026-10-10", { skonto: true, offen: 23_800 });
      expect(await offen(id)).toBe(0);
      expect(await euer()).toBe(23_324);
      await u.bank.storniereBelegzahlung(actor, zahlung, "2026-10-12");
      expect(await offen(id)).toBe(23_800);
      expect(await euer()).toBe(0);
      expect((await salden())[kasse]).toBe(30_000);
      expect((await kassenbuch()).map((z) => z.amount)).toEqual([30_000, -23_324, 23_324]);
      await expect(u.bank.storniereBelegzahlung(actor, zahlung, "2026-10-12")).rejects.toThrow(/schon storniert/);
    });
  });

  it("lehnt ab, was nicht stimmt, und bucht dann nichts", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const id = await beleg();
    await expect(zahle(id, "kasse", 1_000, "2026-10-10")).rejects.toThrow(/Kassenbestand/);
    await expect(zahle(id, "privat", 23_801, "2026-10-10")).rejects.toThrow(/nur noch über/);
    await expect(zahle(id, "privat", 100, "2026-10-04")).rejects.toThrow(/vor dem Belegdatum/);
    await expect(zahle(id, "privat", 100, "2026-12-02")).rejects.toThrow(/Zukunft/);
    await expect(zahle(id, "privat", 100, "2026-10-10", { offen: 5 })).rejects.toThrow(/inzwischen geändert/);
    const selbst = await beleg({
      reverseCharge: "eu",
      supplierUstId: "ATU12345678",
      amounts: [{ taxRate: 1900, net: 23_800, tax: 0 }],
      positions: [{ category: "software", taxRate: 1900, net: 23_800 }],
    } as never);
    await expect(zahle(selbst, "privat", 100, "2026-10-10")).rejects.toThrow(/§ 13b/);
    expect(await u.sql`select 1 from openbuch_belegzahlungen`).toHaveLength(0);
  });

  it("der Beleg lässt sich erst stornieren, wenn die Zahlung storniert ist", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const documents = await import("../belege/index.ts");
    const id = await beleg();
    const { id: zahlung } = await zahle(id, "privat", 5_000, "2026-10-10");
    const storno = () => documents.cancelDocument(actor, id, { reason: "Falscher Lieferant", allocationIds: [] } as never, HEUTE);
    await expect(storno()).rejects.toThrow(/Storniere erst die Zahlung/);
    await u.bank.storniereBelegzahlung(actor, zahlung, "2026-10-11");
    await storno();
    expect(await salden()).toEqual({});
    expect(await euer()).toBe(0);
  });
});
