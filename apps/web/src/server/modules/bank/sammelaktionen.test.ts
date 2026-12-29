import { beforeEach, describe, expect, it } from "vitest";
import { actor, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { kategorisiereUmsaetze, privatSammel, sammelKategorieSchema } from "./sammelaktionen.ts";

/** Mehrere markierte Umsätze auf einmal kategorisieren oder als privat buchen. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Sammelaktionen der Bankliste (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const kategorisiere = (transactionIds: string[], kategorie: string, steuersatz = 0, mehr = {}) =>
    kategorisiereUmsaetze(actor, sammelKategorieSchema.parse({ transactionIds, kategorie: { kategorie, steuersatz }, ...mehr }));
  const salden = async () =>
    Object.fromEntries(
      (
        await u.sql<{ account: string; saldo: number }[]>`
          select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by 1`
      ).map((z) => [z.account, z.saldo]),
    );

  beforeEach(() => firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" }));

  it("bucht alle Ausgaben auf eine Kategorie, mit Notiz an jeder", async () => {
    const ids = [await umsatz(u, -1_000, "2026-10-01", "Hosting"), await umsatz(u, -2_500, "2026-10-02", "Hosting")];
    expect(await kategorisiere(ids, "software", 0, { note: "Server" })).toEqual({ erledigt: 2, fehler: [] });
    expect((await salden())["1200"]).toBe(-3_500);
    const zuordnungen = await u.sql<{ category: string; amount: number }[]>`select category, amount::int as amount from allocations order by amount`;
    expect(zuordnungen).toEqual([
      { category: "software", amount: -2_500 },
      { category: "software", amount: -1_000 },
    ]);
    const detail = await u.bank.transactionDetail(ids[0]!);
    expect(detail?.allocations[0]?.note).toBe("Server");
  });

  it("SKR04: Einnahmen mit 19 % trennen Erlös und Umsatzsteuer je Umsatz", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const ids = [await umsatz(u, 11_900), await umsatz(u, 1_190)];
    expect((await kategorisiere(ids, "erloese", 1900)).erledigt).toBe(2);
    expect(await salden()).toEqual({ "1800": 13_090, "3806": -2_090, "4400": -11_000 });
  });

  it("bucht Bankgebühren und Zinsen auf ihr festes Konto", async () => {
    const [gebuehr, zinsen] = [await umsatz(u, -590), await umsatz(u, 120)];
    await kategorisiereUmsaetze(actor, sammelKategorieSchema.parse({ transactionIds: [gebuehr], kategorie: "gebuehren" }));
    await kategorisiereUmsaetze(actor, sammelKategorieSchema.parse({ transactionIds: [zinsen], kategorie: "zinsertrag" }));
    expect(await salden()).toEqual({ "1200": -470, "2650": -120, "4970": 590 });
  });

  it("lehnt Eingänge und Ausgänge zusammen ab und bucht dann nichts", async () => {
    const ids = [await umsatz(u, 1_000), await umsatz(u, -1_000)];
    await expect(kategorisiere(ids, "software")).rejects.toThrow(/Eingänge oder für Ausgänge/);
    await expect(kategorisiere([ids[0]!], "steuerfrei")).rejects.toThrow(/einzeln/);
    expect(await u.sql`select id from allocations`).toHaveLength(0);
  });

  it("nennt je Umsatz, was nicht ging, und bucht die übrigen", async () => {
    const [alt, neu, zugeordnet] = [
      await umsatz(u, -1_000, "2025-05-05", "Aus dem Vorjahr"),
      await umsatz(u, -2_000, "2026-10-02", "Neu"),
      await umsatz(u, -3_000, "2026-10-03", "Schon da"),
    ];
    await kategorisiere([zugeordnet], "software");
    await u.sql`insert into year_closings (year) values (2025)`;
    const ergebnis = await kategorisiere([alt, neu, zugeordnet], "software");
    expect(ergebnis.erledigt).toBe(1);
    expect(ergebnis.fehler.map((f) => f.id)).toEqual([alt, zugeordnet]);
    expect(ergebnis.fehler[0]).toMatchObject({ umsatz: expect.stringContaining("Aus dem Vorjahr vom 05.05.2025") });
    expect(ergebnis.fehler[1]!.grund).toBe("Der Umsatz ist schon zugeordnet.");
  });

  it("privat: bucht auf dem Geschäftskonto Entnahme und Einlage, kennzeichnet auf dem privaten Konto nur", async () => {
    const [aus, ein] = [await umsatz(u, -5_000), await umsatz(u, 2_000)];
    expect(await privatSammel(actor, { transactionIds: [aus, ein] })).toEqual({ erledigt: 2, fehler: [] });
    expect(await salden()).toEqual({ "1200": -3_000, "1800": 5_000, "1890": -2_000 });

    await u.sql`update bank_accounts set purpose = 'privat'`;
    const einkauf = await umsatz(u, -700, "2026-10-04", "Supermarkt");
    expect(await privatSammel(actor, { transactionIds: [einkauf] })).toEqual({ erledigt: 1, fehler: [] });
    expect(await u.sql`select transaction_id from bank_private_marks`).toEqual([{ transaction_id: einkauf }]);
    expect((await salden())["1200"]).toBe(-3_000);
  });
});
