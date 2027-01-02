import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pleoClient } from "@haben/import";
import { PLEO_FIRMA, pleoAntwort, type PleoAttrappe, pleoAttrappe, pleoFetch, type PleoTestbeleg, type PleoTestbuchung } from "@haben/import/pleo-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firmaAnlegen, kartenVerbindung, tagVor, vor } from "./test-karten.ts";

/* Was bei Pleo später kommt: ein früherer erster Tag, nachträglich abgeschlossene Buchungen und Belege, die erst beim zweiten Mal gelingen */

const jpeg = (nummer: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nummer]);
const kauf = (id: string, betrag: number, tage: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => ({
  ...{ id, family: "CARD_PURCHASE", subFamily: "ONLINE", wirkung: betrag, settledAt: vor(tage), haendler: `Shop ${id}` },
  ...teile,
});
const beleg = (nummer: number, buchung: string, tage: number, bytes = jpeg(nummer)): PleoTestbeleg => ({
  ...{ id: `r${nummer}`, buchung, createdAt: vor(tage), mimeType: "image/jpeg", bytes },
});

describe.skipIf(!testDatabaseUrl)("Nachträge bei Pleo (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;
  // let: was Pleo gerade liefert
  let pleo: PleoAttrappe = pleoAttrappe();
  let holen: typeof fetch | null = null;
  let k: ReturnType<typeof kartenVerbindung>;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    holen = null;
    k = kartenVerbindung(psp, "pleo");
    psp.pleoZugriff.client = ({ schluessel }) => pleoClient({ zugang: schluessel, fetch: holen ?? pleoFetch(pleo), sleep: async () => {} });
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  const verbinden = (tage: number, id?: string, belege = true) =>
    psp.speichereVerbindung(ACTOR, {
      ...{ ...(id ? { id } : {}), provider: "pleo", name: "Pleo", eingabe: id ? {} : { schluessel: pleo.schluessel } },
      ...{ config: { belege }, fetchFrom: tagVor(tage), rhythmus: "taeglich" },
    });
  /** Verbindet, beantwortet die Frage nach dem ersten Abruf und holt die Umsätze */
  const einrichten = async (tage: number, belege = true) => {
    await verbinden(tage, undefined, belege);
    await k.abrufen();
    await psp.bestaetigeRichtung(ACTOR, "pleo", PLEO_FIRMA, "minus");
    return k.abrufen();
  };
  const umsaetze = async () =>
    (await sql`select bank_reference as id, amount::int as betrag from bank_transactions order by booking_date, bank_reference`).map((u) => [u.id, u.betrag]);
  const anfang = async () => (await sql`select cutoff::text as tag, amount::int as betrag from bank_opening_balances order by created_at desc limit 1`)[0];
  const belege = async () =>
    Object.fromEntries(
      (
        await sql`select b.datei_id as id, b.hinweis, u.bank_reference as umsatz from openbuch_anbieter_belege b
          left join openbuch_beleg_umsatz z on z.document_id = b.document_id left join bank_transactions u on u.id = z.transaction_id order by b.datei_id`
      ).map((b) => [b.id, b.hinweis || b.umsatz]),
    );

  it("holt ältere Umsätze und Belege, wenn der erste Tag später zurückgeht, und zieht den Anfangsbestand mit", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("alt", -1_500, 15), kauf("neu", -300, 3)], belege: [beleg(1, "alt", 15), beleg(2, "neu", 3)] });
    await einrichten(6);
    expect([await umsaetze(), await anfang(), await belege()]).toEqual([
      [["neu", -300]],
      { tag: tagVor(7), betrag: 100_300 },
      { r1: expect.stringContaining("vor dem Beginn"), r2: "neu" },
    ]);
    await verbinden(20, (await k.verbindung()).id);
    const ergebnis = await k.abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 1, complete: true });
    expect(ergebnis.messages.join(" ")).toMatch(/Anfangsbestand jetzt am .*1\.018,00/);
    expect([await umsaetze(), await anfang(), await belege()]).toEqual([
      [
        ["alt", -1_500],
        ["neu", -300],
      ],
      { tag: tagVor(21), betrag: 101_800 },
      { r1: "alt", r2: "neu" },
    ]);
    expect(await k.karte()).toMatchObject({ frage: null, inOpenBuch: 100_000 });
    expect(await k.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);

  it("geht nicht hinter Umsätze zurück, die aus einer Datei schon im Konto stehen, und nennt das Übrige", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("uralt", -100, 18), kauf("zwischen", -200, 10), kauf("neu", -300, 3)] });
    await einrichten(6, false);
    await sql`with i as (insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
        select id, 'pleo.csv', ${"a".repeat(64)}, 'csv', ${tagVor(15)}, ${tagVor(12)}, 1, 0 from bank_accounts returning id, bank_account_id)
      insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, purpose, dedup_hash)
        select bank_account_id, id, ${tagVor(12)}, -700, 'EUR', 'Aus Datei', 'Export', 'datei-1' from i`;
    await verbinden(20, (await k.verbindung()).id, false);
    const ergebnis = await k.abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 1 });
    expect((await umsaetze()).map(([id]) => id).toSorted()).toEqual(["neu", "zwischen", null].toSorted());
    expect(ergebnis.messages.join(" ")).toMatch(/stammt nicht aus diesem Abruf|vor dem Stichtag/);
  }, 120_000);

  it("holt eine Buchung, die Pleo erst später abschließt, auch wenn ihr Tag länger her ist als die Überlappung", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 2), kauf("spaet", -4_000, 9, { status: "PENDING" })] });
    await einrichten(12, false);
    pleo.buchungen[1]!.status = "COMPLETED";
    pleo.guthaben -= 4_000;
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await umsaetze()).toEqual([
      ["spaet", -4_000],
      ["b1", -1_000],
    ]);
    expect(await k.karte()).toMatchObject({ guthaben: { betrag: 96_000 }, inOpenBuch: 96_000 });
  }, 120_000);

  it("nimmt einen Beleg, der vor dem ersten Tag entstand, wenn die Zahlung danach abgeschlossen ist", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 5), kauf("b2", -2_000, 3)], belege: [beleg(1, "b1", 7), beleg(2, "b2", 40)] });
    await einrichten(6);
    expect(await belege()).toEqual({ r1: "b1", r2: "b2" });
  }, 120_000);

  it.each([
    ["403", "Datei"],
    ["Schnittstelle", "Missing scope"],
    ["http", "sichere Adresse"],
  ])(
    "holt die übrigen Belege, wenn eine Datei scheitert (%s), und versucht sie beim nächsten Mal wieder",
    async (art, text) => {
      pleo = pleoAttrappe({
        ...{ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 4), kauf("b2", -2_000, 3), kauf("b3", -3_000, 2)] },
        belege: [beleg(1, "b1", 4), beleg(2, "b2", 3), beleg(3, "b3", 2)],
      });
      // let: bis Pleo die Datei wieder hergibt
      let gesperrt = true;
      holen = (async (adresse: string, init?: RequestInit) => {
        if (gesperrt && art === "403" && adresse.includes("/dateien/r1")) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
        if (gesperrt && art === "Schnittstelle" && adresse.includes("/receipts/r1"))
          return Response.json({ error: { type: "FORBIDDEN", message: "Missing scope" } }, { status: 403 });
        const antwort = await pleoAntwort(pleo, new Request(adresse, init));
        if (gesperrt && art === "http" && adresse.includes("/receipts/r1"))
          return new Response((await antwort.text()).replace('"url":"https:', '"url":"http:'), antwort);
        return antwort;
      }) as unknown as typeof fetch;
      const erster = await einrichten(6);
      expect(erster.messages.join(" ")).toMatch(new RegExp(`2 neue Belege.*${text}`));
      expect(erster.messages.join(" ")).toContain("der nächste Abruf versucht es wieder");
      expect(await belege()).toEqual({ r2: "b2", r3: "b3" });
      expect((await k.abrufen()).messages.join(" ")).toContain("der nächste Abruf versucht es wieder");
      gesperrt = false;
      expect((await k.abrufen()).messages.join(" ")).toContain("1 neuer Beleg");
      expect(await belege()).toEqual({ r1: "b1", r2: "b2", r3: "b3" });
    },
    120_000,
  );

  it("holt den Beleg auch, wenn das Guthaben den Kauf belegt und niemand etwas beantwortet hat", async () => {
    pleo = pleoAttrappe({ guthaben: 50_000 });
    await verbinden(6);
    await k.abrufen();
    pleo.buchungen.push(kauf("b1", -1_000, 0, { settledAt: k.eben() }));
    pleo.belege.push({ ...beleg(1, "b1", 0), createdAt: k.eben() });
    pleo.guthaben -= 1_000;
    expect(await k.abrufen()).toMatchObject({ error: null, added: 1 });
    expect([await k.karte(), await belege()]).toMatchObject([{ frage: null, antworten: { lesart: null } }, { r1: "b1" }]);
  }, 120_000);

  it("hängt den Beleg nach dem Umdrehen an die Ausgabe und füllt ihn aus ihr vor", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 4)], belege: [beleg(1, "b1", 4)] });
    await verbinden(6);
    await k.abrufen();
    await psp.bestaetigeRichtung(ACTOR, "pleo", PLEO_FIRMA, "plus");
    await k.abrufen();
    // Als Eingang gelesen, gibt es keine Ausgabe zu belegen
    expect(await belege()).toEqual({ r1: null });
    await psp.bestaetigeRichtung(ACTOR, "pleo", PLEO_FIRMA, "minus");
    await k.abrufen();
    expect(await belege()).toEqual({ r1: "b1" });
    const felder = async () => (await sql`select supplier_name as name, document_date::text as tag, gross::int as brutto, updated_at from documents`)[0]!;
    const gefuellt = await felder();
    expect(gefuellt).toMatchObject({ name: "Shop b1", tag: tagVor(4), brutto: 1_000 });
    await k.abrufen();
    expect(await felder()).toEqual(gefuellt);
  }, 120_000);

  it("lässt dieselbe Datei beim ersten Kauf und nennt es beim zweiten", async () => {
    pleo = pleoAttrappe({
      ...{ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 4), kauf("b2", -1_000, 3)] },
      belege: [beleg(1, "b1", 4, jpeg(7)), beleg(2, "b2", 3, jpeg(7))],
    });
    await einrichten(6);
    expect(await belege()).toMatchObject({ r1: "b1", r2: expect.stringContaining("hängt schon an einem anderen Umsatz") });
  }, 120_000);

  it("nimmt Notizen mit Emoji an der Schnittstelle und mit Steuerzeichen, auch wenn sie erst später dazukommen", async () => {
    pleo = pleoAttrappe({
      guthaben: 100_000,
      buchungen: [kauf("b1", -1_000, 4, { note: `${"a".repeat(299)}😀 Rest` }), kauf("b2", -100, 3, { note: "Notiz\u0000mit NUL" })],
    });
    expect(await einrichten(6, false)).toMatchObject({ error: null, added: 2, complete: true });
    pleo.buchungen[0]!.note = "Kundentermin";
    expect(await k.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);
});
