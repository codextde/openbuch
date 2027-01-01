import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { HEUTE, ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* Verkäufe ohne Rechnung mit deutscher Umsatzsteuer an Privatkunden in anderen EU-Ländern: Sie zählen zur Schwelle, sobald ihr Land feststeht */
describe.skipIf(!testDatabaseUrl)("Schwelle von 10.000 € mit Verkäufen ohne Rechnung (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let oss: typeof import("./index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;
  const actor = "oss";
  const erloese = (land?: string, leistungstag = "2026-09-29") => ({ kategorie: "erloese", steuersatz: 1900, ...(land && { oss: { land, leistungstag } }) });
  const schwelle = async (jahr = 2026) => (await rechnungen.euSchwellenStand(jahr)).laufend.schwelle;
  const bar = (steuer: object, amount = 11_900) =>
    bank.createCashIncome(
      actor,
      { date: "2026-10-02", amount, text: "Messe Wien", steuer: { behandlung: "regulaer", steuersatz: 1900, ...steuer } } as never,
      HEUTE,
    );
  /** Ein Verkauf am Marktplatz über 119 €, schon auf Erlöse gebucht */
  const marktplatz = async (betraege: number[] = [11_900], land?: string) => {
    const ids = await aufbau.umsaetze(
      ...betraege.map((b, i) => ({ datum: "02.10.26", betrag: (b / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 }), zweck: `Bestellung 47${i}` })),
    );
    await sql`update bank_accounts set purpose = 'zahlungsdienstleister', provider = 'ebay', name = 'eBay', iban = null, ledger_index = 1`;
    for (const [i, id] of ids.entries()) await aufbau.buche(id, betraege[i]!, erloese(land));
    return ids;
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    oss = await import("./index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    aufbau = await ossAufbau(sql);
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await aufbau.firma();
  });

  it("zählt Zahlung und Bareinnahme mit Land am Tag der Leistung; Buchung und Voranmeldung bleiben deutsch", async () => {
    await marktplatz([11_900], "NL");
    await bar({ oss: { land: "AT", leistungstag: "2026-10-01" } });
    expect(await sql`select account, credit::int as credit from journal_lines where credit > 0 order by account, credit`).toMatchObject([
      { account: "1776", credit: 1_900 },
      { account: "1776", credit: 1_900 },
      { account: "8400", credit: 10_000 },
      { account: "8400", credit: 10_000 },
    ]);
    const stand = await rechnungen.euSchwellenStand(2026);
    expect(stand).toMatchObject({ laufend: { schwelle: 20_000 }, stufe: "darunter" });
    expect(stand.rechnungen).toMatchObject([
      { quelle: "kasse", land: "AT", leistungstag: "2026-10-01", kunde: "Messe Wien" },
      { quelle: "bank", land: "NL", leistungstag: "2026-09-29" },
    ]);
    const { ustYear } = await import("../jahreserklaerung/ust-erklaerung.ts");
    expect((await ustYear(2026)).figures).toMatchObject({ kz213: 20_000, kz214: 0 });
    expect((await oss.ossMeldung({ jahr: 2026, quartal: 3 }, HEUTE))?.zeilen ?? []).toEqual([]);
  });

  it("fragt nur bei Marktplatz und Zahlungsdienstleister nach dem Land und nimmt die Antwort nachträglich, auch zweimal", async () => {
    await marktplatz([11_900, 23_800, 5_950]);
    const kasse = await bar({});
    expect(await rechnungen.euOhneLand(2026)).toMatchObject({ anzahl: 3, netto: 35_000, konten: [{ konto: "eBay", anzahl: 3 }] });
    const verkaeufe = await rechnungen.euVerkaeufeJahr(2026);
    expect(verkaeufe).toHaveLength(4);
    const id = (netto: number) => verkaeufe.find((v) => v.netto === netto && v.quelle === "bank")!.id;
    const journal = await sql`select * from journal_lines order by id`;
    for (const _ of [1, 2]) await rechnungen.setzeEuVerkaeufe(actor, { bank: [id(10_000), id(20_000)], kasse: [], land: "FR" });
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [id(5_000)], kasse: [kasse.id], land: null });
    expect(await schwelle()).toBe(30_000);
    expect(await rechnungen.euOhneLand(2026)).toMatchObject({ anzahl: 0 });
    // Berichtigt: doch nach Deutschland
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [id(20_000)], kasse: [], land: null });
    expect(await schwelle()).toBe(10_000);
    expect(await sql`select * from journal_lines order by id`).toEqual(journal);
    // Zweimal dasselbe schreibt nichts: je Verkauf einmal angelegt, einer davon berichtigt
    expect(await sql`select action, count(*)::int as n from audit_log where table_name = 'openbuch_eu_verkaeufe' group by 1 order by 1`).toMatchObject([
      { action: "INSERT", n: 4 },
      { action: "UPDATE", n: 1 },
    ]);
  });

  it("zwei Personen antworten gleichzeitig: Es bleibt eine Angabe je Verkauf", async () => {
    await marktplatz();
    const [verkauf] = await rechnungen.euVerkaeufeJahr(2026);
    const setze = (land: string) => rechnungen.setzeEuVerkaeufe(actor, { bank: [verkauf!.id], kasse: [], land });
    await Promise.all([setze("FR"), setze("NL")]);
    expect(await schwelle()).toBe(10_000);
    expect(await sql`select count(*)::int as n from openbuch_eu_verkaeufe`).toEqual([{ n: 1 }]);
  });

  it("zählt aufgehobene und stornierte Verkäufe nicht, eine Erstattung mindert", async () => {
    await marktplatz([11_900], "NL");
    const kasse = await bar({ oss: { land: "AT", leistungstag: "2026-10-01" } });
    const [retoure] = await aufbau.umsaetze({ datum: "05.10.26", betrag: "-59,50", zweck: "Retoure 99" });
    await aufbau.buche(retoure!, -5_950, erloese("NL"));
    expect(await schwelle()).toBe(15_000);
    await bank.storniereKassenzeile(actor, { id: kasse.id, grund: "", am: "heute" }, HEUTE);
    expect(await schwelle()).toBe(5_000);
    const [zuordnung] = await sql`select id from allocations where amount = 11900`;
    await bank.reverseAllocation(actor, zuordnung!.id, "2026-10-06");
    expect(await schwelle()).toBe(-5_000);
    await expect(rechnungen.setzeEuVerkaeufe(actor, { bank: [zuordnung!.id], kasse: [], land: "FR" })).rejects.toThrow("gibt es nicht mehr");
  });

  it("lehnt deutsche Steuer ab, sobald der Verkauf über die Schwelle führt oder die Steuer des Ziellands gilt", async () => {
    await marktplatz([1_190_000], "NL");
    const [zweiter] = await aufbau.umsaetze({ datum: "03.10.26", betrag: "1,19", zweck: "Bestellung 500" });
    await expect(aufbau.buche(zweiter!, 119, erloese("FR", "2026-10-03"))).rejects.toThrow("Mit diesem Verkauf liegen deine Umsätze");
    await expect(bar({ oss: { land: "AT", leistungstag: "2026-10-01" } }, 119)).rejects.toThrow("Mit diesem Verkauf liegen deine Umsätze");
    expect(await sql`select count(*)::int as n from cash_entries`).toEqual([{ n: 0 }]);
    // Nachträglich angegeben bleibt die Buchung stehen, und der Stand zeigt die Überschreitung
    await aufbau.buche(zweiter!, 119, erloese());
    const offen = (await rechnungen.euVerkaeufeJahr(2026)).find((v) => !v.antwort)!;
    await rechnungen.setzeEuVerkaeufe(actor, { bank: [offen.id], kasse: [], land: "FR" });
    expect(await rechnungen.euSchwellenStand(2026)).toMatchObject({ stufe: "ueberschritten", ueberschreitend: { nummer: "03.10.2026" } });

    await aufbau.firma("SKR04", "soll");
    await oss.speichereOssWechsel(actor, { ab: "2026-07-01", verfahren: "zielland", grund: "verzicht" });
    await expect(marktplatz([11_900], "NL")).rejects.toThrow("gilt für Privatkunden in Niederlande schon die Umsatzsteuer dort");
  });

  it("lehnt Deutschland, fremde Länder und Leistungen weit nach der Zahlung ab", async () => {
    await marktplatz();
    const [verkauf] = await rechnungen.euVerkaeufeJahr(2026);
    const setze = (werte: object) => rechnungen.setzeEuVerkaeufe(actor, { bank: [verkauf!.id], kasse: [], land: "FR", ...werte });
    await expect(setze({ land: "DE" })).rejects.toThrow("andere");
    await expect(setze({ land: "US" })).rejects.toThrow("andere");
    await expect(setze({ leistungstag: "2062-01-01" })).rejects.toThrow("zu weit nach der Zahlung");
    // Der Verkauf vom Oktober, geliefert im Januar darauf, zählt im neuen Jahr
    await setze({ leistungstag: "2027-01-05" });
    expect([await schwelle(2026), await schwelle(2027)]).toEqual([0, 10_000]);
  });
});
