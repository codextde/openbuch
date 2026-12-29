import { beforeEach, describe, expect, it } from "vitest";
import { actor, firma, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { mitKontierung } from "./test-kontierung.ts";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { storeExchangeRates } from "../stammdaten/index.ts";
import { abbuchungenZumFremdbeleg, bucheFremdbelegMitUmsatz } from "./fremdbeleg.ts";
import { updateDocument, uploadDocument } from "./index.ts";

/** Beleg in US-Dollar und seine Abbuchung in Euro. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Fremdwährungsbeleg und Abbuchung (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const lauf = { nr: 0 };
  // 100,00 USD zu 1,25 USD je Euro sind 80,00 €
  const beleg = async (exchangeRate: string | null = null) => {
    lauf.nr += 1;
    const { id } = await uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, lauf.nr, 77]),
      filename: `usd-${lauf.nr}.jpg`,
    });
    await updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Example Software Inc.",
        supplierUstId: "",
        invoiceNumber: `US-${lauf.nr}`,
        documentDate: "2026-09-20",
        dueDate: null,
        category: "software",
        payment: "bank",
        note: "",
        currency: "USD",
        exchangeRate,
        amounts: [{ taxRate: 0, net: 0, tax: 0, originalNet: 10_000, originalTax: 0 }],
      } as never),
    );
    const [zeile] = await u.sql<{ updated_at: string }[]>`select updated_at from documents where id = ${id}`;
    return { id, version: new Date(zeile!.updated_at).toISOString() };
  };
  const angaben = { currency: "USD", original: 10_000, documentDate: "2026-09-20", exchangeRate: null } as const;
  const salden = () =>
    u.sql<{ account: string; saldo: number }[]>`
      select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by account`;

  beforeEach(async () => {
    await u.sql`delete from documents where locked_at is null`;
    await leeren(u.sql)`truncate exchange_rates`;
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
  });

  it("findet die Abbuchung innerhalb von zehn Tagen und drei Prozent", async () => {
    await storeExchangeRates(actor, [{ currency: "USD", month: "2026-09", rate: "1.25" }], "bmf");
    const passt = await umsatzMit(u, { betrag: -8_120, datum: "2026-09-22", name: "EXAMPLE SOFTWARE" });
    await umsatzMit(u, { betrag: -8_400, datum: "2026-09-22", name: "ANDERE" });
    await umsatzMit(u, { betrag: -8_000, datum: "2026-10-05", name: "ZU SPAET" });
    const { treffer, tageskurs } = await abbuchungenZumFremdbeleg(angaben);
    expect(tageskurs).toBe(false);
    expect(treffer.map((t) => t.umsatz.id)).toEqual([passt]);
  });

  it("nimmt zum Finden den letzten Kurs, solange der des Monats fehlt, bucht aber nicht damit", async () => {
    await storeExchangeRates(actor, [{ currency: "USD", month: "2026-08", rate: "1.25" }], "bmf");
    const transactionId = await umsatzMit(u, { betrag: -8_000, datum: "2026-09-22" });
    expect((await abbuchungenZumFremdbeleg(angaben)).treffer).toHaveLength(1);
    await expect(bucheFremdbelegMitUmsatz(actor, { ...(await beleg()), transactionId })).rejects.toThrow(/Kurs/);
    expect(await u.sql`select 1 from allocations`).toHaveLength(0);
    expect(await u.sql`select 1 from journal_entries`).toHaveLength(0);
  });

  it.each([
    { abbuchung: 8_120, differenz: 120 },
    { abbuchung: 7_900, differenz: -100 },
    { abbuchung: 8_000, differenz: 0 },
  ])("bucht zum Monatskurs und den Unterschied von $differenz Cent als Kursdifferenz", async ({ abbuchung, differenz }) => {
    await storeExchangeRates(actor, [{ currency: "USD", month: "2026-09", rate: "1.25" }], "bmf");
    const transactionId = await umsatzMit(u, { betrag: -abbuchung, datum: "2026-09-22", name: "EXAMPLE SOFTWARE" });
    await bucheFremdbelegMitUmsatz(actor, { ...(await beleg()), transactionId });
    const stand = new Map((await salden()).map((s) => [s.account, s.saldo]));
    expect(stand.get("1200")).toBe(-abbuchung);
    // Verbindlichkeit ausgeglichen, Aufwand zum Monatskurs, Kursverlust 2150 oder Kursgewinn 2660
    expect(stand.get("1600")).toBeUndefined();
    expect(stand.get(differenz > 0 ? "2150" : "2660")).toBe(differenz === 0 ? undefined : differenz);
    expect([...stand.values()].filter((s) => s === 8_000)).toHaveLength(1);
  });
});
