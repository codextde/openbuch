import { ACCOUNTS, KAPITAL_KONTEN, type Kontenrahmen, wirtschaftsjahrZu } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { today } from "../../../today.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";

/*
 * Anlagen nach einem Wechsel des Kontenrahmens: Server 3.600,00 € über 36 Monate, im Vorjahr angeschafft, monatliche AfA an. Der
 * Wechsel gilt ab dem laufenden Jahr, wie ihn die Datenbank erlaubt; die Tage hängen deshalb am heutigen.
 */
describe.skipIf(!testDatabaseUrl)("Anlagen nach dem Wechsel des Kontenrahmens (Postgres)", () => {
  let sql: postgres.Sql;
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let buch: typeof import("../index.ts");
  let abschluss: typeof import("../../jahresabschluss/index.ts");
  let documents: typeof import("../../belege/documents.ts");
  let withActor: typeof import("../../../db/actor.ts").withActor;
  const actor = "test:afa";
  const heute = today();
  const { jahr } = wirtschaftsjahrZu(heute, { beginnMonat: 1 });
  const FEBRUAR = `${jahr}-02-10`;

  beforeAll(async () => {
    sql = await setupTestDb();
    auswertungen = await import("../../auswertungen/index.ts");
    buch = await import("../index.ts");
    abschluss = await import("../../jahresabschluss/index.ts");
    documents = await import("../../belege/documents.ts");
    ({ withActor } = await import("../../../db/actor.ts"));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_kontenrahmen_vortraege, openbuch_kontenrahmen_konten, year_closings, annual_submissions, openbuch_anlagen_storno,
      openbuch_anlagen_afa_storno, asset_additions, asset_depreciations, assets, document_amounts, documents, journal_lines, journal_entries, company cascade`;
    await sql`update openbuch_afa_einstellung set monatlich_ab = null`;
  });

  const firma = (rechtsform: string, kr: Kontenrahmen) =>
    sql`insert into company (id, name, rechtsform, kontenrahmen, versteuerung, einkunftsart, bundesland, founded_on)
      values (1, 'Nordlicht', ${rechtsform}, ${kr}, 'soll', 'gewerbe', 'BY', ${`${jahr - 1}-01-02`})`;
  const buche = (date: string, zeilen: [konto: string, saldo: number][]) =>
    withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        ...{ date, description: "Test", sourceType: "manuell", sourceId: crypto.randomUUID() },
        lines: zeilen.map(([account, saldo]) => ({ account, debit: Math.max(saldo, 0), credit: Math.max(-saldo, 0), taxCode: null })),
      }),
    );
  const server = {
    ...({ name: "Server", kind: "buero", method: "linear", cost: 360_000, usefulLifeMonths: 36, note: "", disposalDate: null } as const),
    ...{ acquisitionDate: `${jahr - 1}-01-05` },
  };
  const wechsle = (von: Kontenrahmen) => auswertungen.wechsleKontenrahmen(actor, { von, nummern: {}, bestaende: {} }, heute);
  /** AfA des Jahres laut Journal, je Monat oder ganz */
  const afa = async (bis = `${jahr}-12-31`) =>
    (
      await sql`select coalesce(sum(l.debit - l.credit), 0)::int as summe from journal_lines l join journal_entries e on e.id = l.entry_id
        where l.account in ('4830', '6220') and e.date between ${`${jahr}-01-01`} and ${bis}`
    )[0]!.summe as number;

  /** Vorjahr gebucht und, wenn bilanziert wird, abgeschlossen; danach der Wechsel von SKR03 zu SKR04 */
  async function mitServer(rechtsform: string, wechsel = true) {
    await firma(rechtsform, wechsel ? "SKR03" : "SKR04");
    const { id } = await buch.createAsset(actor, server as Parameters<typeof buch.createAsset>[1]);
    await buch.bookDepreciation(actor, jahr - 1, heute);
    if (rechtsform === "gmbh") await abschluss.closeYear(actor, jahr - 1, heute);
    if (wechsel) await wechsle("SKR03");
    await buch.afaMonatlichStellen(actor, true, `${jahr}-01-15`);
    return id;
  }

  /** So buchte der Lauf vor der Korrektur: jeden Monat noch einmal */
  const nochEinmal = (id: string, tag: string) =>
    withActor(actor, async (tx) =>
      buch.post(tx, await buch.openBooks(tx), {
        ...{ date: tag, description: `AfA ${tag.slice(5, 7)}/${jahr} · Server`, sourceType: "asset", sourceId: id },
        lines: [
          { account: "6220", debit: 10_000, credit: 0, taxCode: null },
          { account: "0650", debit: 0, credit: 10_000, taxCode: null },
        ],
      }),
    );

  it.each([
    ["GmbH", "gmbh", true],
    ["Einzelunternehmen mit EÜR", "einzelunternehmen", true],
    ["GmbH ohne Wechsel", "gmbh", false],
  ])("%s: bucht den Monat einmal und das Jahr mit 1.200,00 €", async (_, rechtsform, wechsel) => {
    await mitServer(rechtsform, wechsel);
    expect(await buch.runDueMonatsAfa(FEBRUAR)).toEqual({ gebucht: 1 });
    expect(await buch.runDueMonatsAfa(FEBRUAR)).toEqual({ gebucht: 0 });
    expect(await buch.runDueMonatsAfa(FEBRUAR)).toEqual({ gebucht: 0 });
    expect(await afa()).toBe(10_000);
    expect(await buch.doppelteMonatsAfa()).toEqual([]);
    expect(await buch.afaBuchenStand(jahr, `${jahr}-12-31`)).toMatchObject({ summe: 110_000 });
    await buch.bookDepreciation(actor, jahr, `${jahr}-12-31`);
    expect(await afa()).toBe(120_000);
  });

  it("zeigt doppelte Monate und storniert sie, die Buchungen bleiben im Journal", async () => {
    const id = await mitServer("gmbh");
    await buch.runDueMonatsAfa(FEBRUAR);
    await nochEinmal(id, `${jahr}-01-31`);
    await nochEinmal(id, `${jahr}-01-31`);
    expect(await buch.doppelteMonatsAfa()).toEqual([{ id, name: "Server", jahr, anzahl: 2, betrag: 20_000, gesperrt: false, erklaert: false }]);
    const vorher = await sql`select id, locked_at from journal_entries order by id`;
    expect(await buch.doppelteAfaStornieren(actor, { id, jahr }, FEBRUAR)).toEqual({ storniert: 3 });
    expect(await afa(`${jahr}-01-31`)).toBe(10_000);
    const ids = new Set((await sql`select id from journal_entries`).map((r) => r.id));
    expect(vorher.every((r) => ids.has(r.id))).toBe(true);
    expect(await buch.doppelteMonatsAfa()).toEqual([]);
    await expect(buch.doppelteAfaStornieren(actor, { id, jahr }, FEBRUAR)).rejects.toThrow("keine AfA mehr doppelt");
  });

  it("findet die Monate auch neben der vollen AfA des Jahres; ein abgeschlossenes Jahr zeigt sie nur", async () => {
    const id = await mitServer("gmbh");
    await buch.bookDepreciation(actor, jahr, `${jahr}-12-31`);
    for (const _ of [1, 2, 3]) await nochEinmal(id, `${jahr}-01-31`);
    expect(await afa()).toBe(150_000);
    expect(await buch.doppelteMonatsAfa()).toMatchObject([{ anzahl: 3, betrag: 30_000, gesperrt: false }]);
    await ohneTrigger(sql, async (tx) => {
      await tx`insert into year_closings
        select (jsonb_populate_record(null::year_closings, to_jsonb(y) || jsonb_build_object('id', gen_random_uuid(), 'year', ${jahr}::int))).* from year_closings y`;
    });
    expect(await buch.doppelteMonatsAfa()).toMatchObject([{ gesperrt: true }]);
    await expect(buch.doppelteAfaStornieren(actor, { id, jahr }, `${jahr}-12-31`)).rejects.toThrow("abgeschlossen");
    await ohneTrigger(sql, async (tx) => {
      await tx`delete from year_closings where year = ${jahr}`;
    });
    await buch.doppelteAfaStornieren(actor, { id, jahr }, `${jahr}-12-31`);
    expect(await afa()).toBe(120_000);
    expect(await buch.doppelteMonatsAfa()).toEqual([]);
  });

  it("nimmt nach dem Wechsel nachträgliche Anschaffungskosten von 500,00 € an", async () => {
    const id = await mitServer("gmbh");
    const beleg = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]), filename: "speicher.jpg" });
    const angaben = {
      ...{ supplierName: "Rechnerhaus", supplierUstId: "", invoiceNumber: "N-1", documentDate: `${jahr}-01-08`, serviceFrom: null, dueDate: null },
      ...{ category: "anlage", payment: "bank", note: "", amounts: [{ taxRate: 1900, net: 50_000, tax: 9_500 }] },
      asset: { name: "Server", kind: "buero", method: "linear", usefulLifeMonths: 36, assetId: id },
    } as const;
    await documents.updateDocument(actor, beleg.id, mitKontierung(angaben as never));
    await documents.bookDocument(actor, beleg.id);
    const [zeile] = await sql`select l.account, l.debit::int as betrag from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_id = ${beleg.id} and l.debit = 50000`;
    expect(zeile).toEqual({ account: "0650", betrag: 50_000 });
    // 100,00 € im Monat und die 500,00 € auf die 24 Monate, die noch bleiben
    await buch.bookDepreciation(actor, jahr, `${jahr}-12-31`);
    expect(await afa()).toBe(145_000);
  });

  it("kennt die eingeforderte Einlage von 12.500,00 € auch nach dem Wechsel, bis sie eingezahlt ist", async () => {
    await firma("gmbh", "SKR03");
    const [k3, k4] = [ACCOUNTS.SKR03, ACCOUNTS.SKR04];
    await buche(`${jahr - 1}-01-02`, [
      [k3.gesellschafter, 1_250_000],
      [KAPITAL_KONTEN.SKR03.nichtEingefordert, 1_250_000],
      [KAPITAL_KONTEN.SKR03.gezeichnet, -2_500_000],
    ]);
    const gruendung = await buch.gebuchteBargruendung();
    expect([await buch.offeneEinlage(), gruendung?.eingefordert]).toEqual([1_250_000, 1_250_000]);
    await abschluss.closeYear(actor, jahr - 1, heute);
    await wechsle("SKR03");
    expect(await buch.offeneEinlage()).toBe(1_250_000);
    // Auch die Eröffnungsbilanz zum Gründungstag liest die Gründung in ihrem alten Kontenrahmen
    expect(await buch.gebuchteBargruendung()).toEqual(gruendung);
    await buche(`${jahr}-01-10`, [
      [k4.bank, 500_000],
      [k4.gesellschafter, -500_000],
    ]);
    expect(await buch.offeneEinlage()).toBe(750_000);
  });
});
