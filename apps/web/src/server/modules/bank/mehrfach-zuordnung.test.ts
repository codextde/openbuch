import { beforeEach, describe, expect, it } from "vitest";
import { actor, firma, korrektur, rechnung, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { type MehrfachInput, mehrfachSchema, ordneMehrereZu } from "./mehrfach-zuordnung.ts";
import { reverseAllocation } from "./allocation-reversal.ts";

/** Ein Umsatz auf mehrere offene Posten, je Posten mit Teilbetrag und auf Wunsch mit Skonto. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Mehrere Posten zu einem Umsatz (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const zaehler = { beleg: 0 };

  const offen = async (id: string) => (await u.bank.transactionDetail(id))!.transaction.open;
  const postenOffen = async (id: string) => (await u.bank.openItems()).find((p) => p.id === id)?.open ?? 0;
  const salden = async () =>
    Object.fromEntries(
      (
        await u.sql<{ account: string; saldo: number }[]>`
          select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by 1`
      ).map((z) => [z.account, z.saldo]),
    );
  const ohneAbweichung = async () => {
    expect(u.reports.abweichungen((await u.reports.vatAbgleich({ year: 2026, month: 10 })).zeilen)).toEqual([]);
    expect(u.reports.abweichungen((await u.reports.euerAbgleich(2026)).zeilen)).toEqual([]);
  };
  const zuordnen = (transactionId: string, teile: MehrfachInput["teile"], offenerRest?: number) =>
    ordneMehrereZu(actor, mehrfachSchema.parse({ transactionId, teile, offen: offenerRest }));

  async function beleg(netto: number, steuer: number) {
    const documents = await import("../belege/index.ts");
    zaehler.beleg += 1;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, zaehler.beleg]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `beleg-${zaehler.beleg}.jpg` });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Papierhandel Beispiel",
        supplierUstId: "",
        invoiceNumber: `P-${zaehler.beleg}`,
        documentDate: "2026-09-20",
        dueDate: null,
        category: "buero",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: netto, tax: steuer }],
      }),
    );
    await documents.bookDocument(actor, id);
    return id;
  }

  beforeEach(async () => {
    await u.sql`delete from documents where status <> 'gebucht'`;
  });

  for (const [kontenrahmen, versteuerung, konten] of [
    ["SKR03", "soll", { bank: "1200", ust: "1776", erloes: "8400", skonto: "8730" }],
    ["SKR04", "ist", { bank: "1800", ust: "3806", erloes: "4400", skonto: "4730" }],
  ] as const) {
    it(`${kontenrahmen}, ${versteuerung}: zwei Rechnungen, eine mit Skonto, und zurück`, async () => {
      await firma(u, { kontenrahmen, versteuerung });
      const a = await rechnung(u, [{ netto: 100_000, satz: 1900 }]);
      const b = await rechnung(u, [{ netto: 50_000, satz: 1900 }]);
      const vorher = await salden();
      // 1.190,00 € mit 2 % Skonto (23,80 €) und 595,00 €
      const zahlung = await umsatz(u, 116_620 + 59_500);
      await zuordnen(zahlung, [
        { kind: "invoice", invoiceId: a.id, amount: 116_620, skonto: 2_380 },
        { kind: "invoice", invoiceId: b.id, amount: 59_500 },
      ]);
      expect(await offen(zahlung)).toBe(0);
      expect([await postenOffen(a.id), await postenOffen(b.id)]).toEqual([0, 0]);
      // Skonto netto 20,00 €, Umsatzsteuer 285,00 − 3,80 € (§ 17 Abs. 1 UStG)
      expect(await salden()).toMatchObject({ [konten.bank]: 176_120, [konten.erloes]: -150_000, [konten.skonto]: 2_000, [konten.ust]: -28_120 });
      await ohneAbweichung();

      const [erste] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${zahlung} limit 1`;
      await reverseAllocation(actor, erste!.id, "2026-10-01");
      expect(await offen(zahlung)).toBe(176_120);
      expect([await postenOffen(a.id), await postenOffen(b.id)]).toEqual([119_000, 59_500]);
      expect(await salden()).toEqual(vorher);
    });
  }

  it("zwei Belege, einer mit erhaltenem Skonto: Die Vorsteuer sinkt mit", async () => {
    const [a, b] = [await beleg(10_000, 1_900), await beleg(20_000, 3_800)];
    const zahlung = await umsatz(u, -(11_662 + 23_800), "2026-10-05", "Papierhandel Beispiel");
    await zuordnen(zahlung, [
      { kind: "document", documentId: a, amount: -11_662, skonto: -238 },
      { kind: "document", documentId: b, amount: -23_800 },
    ]);
    expect(await offen(zahlung)).toBe(0);
    expect(await u.sql`select kind, amount::int as amount from write_offs`).toEqual([{ kind: "skontoErhalten", amount: -238 }]);
    expect((await salden())["1576"]).toBe(5_700 - 38);
    await ohneAbweichung();
  });

  it("lässt den Rest des Umsatzes offen und verrechnet eine Korrektur", async () => {
    const a = await rechnung(u, [{ netto: 100_000, satz: 1900 }]);
    const minus = await korrektur(u, a.id, [{ netto: -10_000, satz: 1900 }]);
    const zahlung = await umsatz(u, 120_000);
    await zuordnen(zahlung, [
      { kind: "invoice", invoiceId: a.id, amount: 119_000 },
      { kind: "invoice", invoiceId: minus.id, amount: -11_900 },
    ]);
    expect(await offen(zahlung)).toBe(12_900);
    expect([await postenOffen(a.id), await postenOffen(minus.id)]).toEqual([0, 0]);
  });

  it("bucht nichts, wenn die Posten zusammen zu viel sind, sich doppeln oder der angezeigte Stand nicht mehr gilt", async () => {
    const a = await rechnung(u, [{ netto: 100_000, satz: 1900 }]);
    const b = await rechnung(u, [{ netto: 50_000, satz: 1900 }]);
    const zahlung = await umsatz(u, 150_000);
    const teil = (id: string, amount: number, skonto?: number) => ({ kind: "invoice" as const, invoiceId: id, amount, skonto });
    await expect(zuordnen(zahlung, [teil(a.id, 119_000), teil(b.id, 59_500)])).rejects.toThrow(/zusammen 1\.785,00\s€, offen sind nur 1\.500,00\s€/);
    await expect(zuordnen(zahlung, [teil(a.id, 100_000, 5_000), teil(b.id, 50_000)])).rejects.toThrow(/Skonto wären jetzt 190,00\s€, nicht 50,00\s€/);
    await expect(zuordnen(zahlung, [teil(a.id, 119_000, 500), teil(b.id, 31_000)])).rejects.toThrow(/nach der Zahlung noch etwas offen/);
    await expect(zuordnen(zahlung, [teil(a.id, 119_000), teil(b.id, 31_000)], 140_000)).rejects.toThrow(/offene Betrag hat sich/);
    expect(mehrfachSchema.safeParse({ transactionId: zahlung, teile: [teil(a.id, 1), teil(a.id, 2)] }).success).toBe(false);
    expect(await u.sql`select id from allocations`).toHaveLength(0);
    expect(await u.sql`select id from write_offs`).toHaveLength(0);
  });

  it("verlangt bei einer offenen Korrektur sie statt eines Skontos", async () => {
    const a = await rechnung(u, [{ netto: 100_000, satz: 1900 }]);
    await korrektur(u, a.id, [{ netto: -10_000, satz: 1900 }]);
    const zahlung = await umsatz(u, 107_100);
    await expect(zuordnen(zahlung, [{ kind: "invoice", invoiceId: a.id, amount: 107_100, skonto: 11_900 }])).rejects.toThrow(/offene Korrektur/);
  });

  it("Suche: der beste Treffer zuerst, gezählt werden alle", async () => {
    const { suchePosten } = await import("./posten-suche.ts");
    const a = await rechnung(u, [{ netto: 100_000, satz: 1900 }]);
    const b = await rechnung(u, [{ netto: 50_000, satz: 1900 }]);
    const c = await beleg(1_000, 190);
    const zahlung = await umsatz(u, 59_500);
    const alle = await suchePosten(zahlung, "");
    expect(alle.gesamt).toBe(3);
    expect(alle.treffer.map((t) => t.id)).toEqual([b.id, a.id, c]);
    expect(alle.treffer[0]!.gruende.length).toBeGreaterThan(0);
    expect(alle.treffer[2]).toMatchObject({ gesamt: -1_190, gruende: [] });
    expect((await suchePosten(zahlung, "1190")).treffer.map((t) => t.id)).toEqual([a.id]);
    expect((await suchePosten(zahlung, `nordwerk ${b.number}`)).treffer.map((t) => t.id)).toEqual([b.id]);
    expect(await suchePosten(zahlung, "gibt es nicht")).toEqual({ treffer: [], gesamt: 0 });
  });
});
