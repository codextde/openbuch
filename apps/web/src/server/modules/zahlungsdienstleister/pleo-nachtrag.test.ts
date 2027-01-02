import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type PleoAttrappe, type PleoTestbeleg } from "@haben/import/pleo-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { attrappenEinhaengen, firmaAnlegen, GEHT_AUF, kauf, pleoWelt, tagVor, vor } from "./test-karten.ts";

/* Was bei Pleo später kommt: ein früherer erster Tag, nachträglich abgeschlossene Buchungen und Belege, die erst beim zweiten Mal gelingen */

const jpeg = (nummer: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, nummer]);
const beleg = (nummer: number, buchung: string, tage: number, bytes = jpeg(nummer)): PleoTestbeleg => ({
  ...{ id: `r${nummer}`, buchung, createdAt: vor(tage), mimeType: "image/jpeg", bytes },
});

describe.skipIf(!testDatabaseUrl)("Nachträge bei Pleo (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let sql: postgres.Sql;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    attrappenEinhaengen(psp);
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  const MIT_BELEGEN = { belege: true };
  const welt = (teile: Partial<PleoAttrappe>) => pleoWelt(psp, sql, { guthaben: 100_000, ...teile });
  /** Verbindet, nimmt nach dem ersten Abruf jeden Vorschlag an und holt die Umsätze */
  const einrichten = async (w: ReturnType<typeof welt>, tage: number, config = MIT_BELEGEN) => {
    await w.verbinden(tage, config);
    await w.abrufen();
    const zeilen = (await w.karte()).wartend.flatMap((g) => g.zeilen);
    return w.entscheideUndRufeAb(Object.fromEntries(zeilen.map((z) => [z.id, z.vorschlag!])));
  };
  const belege = async () =>
    Object.fromEntries(
      (
        await sql`select b.datei_id as id, b.hinweis, u.bank_reference as umsatz from openbuch_anbieter_belege b
          left join openbuch_beleg_umsatz z on z.document_id = b.document_id left join bank_transactions u on u.id = z.transaction_id order by b.datei_id`
      ).map((b) => [b.id, b.hinweis || b.umsatz]),
    );

  it("holt ältere Umsätze und Belege, wenn der erste Tag später zurückgeht, und rechnet den Anfangsbestand neu", async () => {
    const w = welt({ buchungen: [kauf("alt", -1_500, 15), kauf("neu", -300, 3)], belege: [beleg(1, "alt", 15), beleg(2, "neu", 3)] });
    await einrichten(w, 6);
    expect([await w.umsaetze(), await w.anfang(), await belege()]).toEqual([
      { neu: -300 },
      [[tagVor(7), 100_300]],
      { r1: expect.stringContaining("vor dem Beginn"), r2: "neu" },
    ]);
    await w.verbinden(20, MIT_BELEGEN);
    await w.abrufen();
    // Bisher belegt kein Guthaben die Lesart: Auch die ältere braucht eine Entscheidung
    expect(await w.wartend()).toEqual([["erste", null, { alt: -1_500 }]]);
    const ergebnis = await w.entscheideUndRufeAb({ alt: -1_500 });
    expect(ergebnis).toMatchObject({ error: null, added: 1, complete: true });
    expect(ergebnis.messages.join(" ")).toMatch(/Anfangsbestand jetzt am .*1\.018,00/);
    expect([await w.umsaetze(), (await w.anfang()).at(-1), await belege()]).toEqual([
      { alt: -1_500, neu: -300 },
      [tagVor(21), 101_800],
      { r1: "alt", r2: "neu" },
    ]);
    expect(await w.vergleich()).toEqual(GEHT_AUF);
    expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);

  it("holt eine Buchung, die Pleo erst später abschließt, auch wenn ihr Tag länger her ist als die Überlappung", async () => {
    const w = welt({ buchungen: [kauf("b1", -1_000, 2), kauf("spaet", -4_000, 9, { status: "PENDING" })] });
    await einrichten(w, 12, { belege: false });
    w.a.buchungen[1]!.status = "COMPLETED";
    w.a.guthaben -= 4_000;
    expect(await w.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ spaet: -4_000, b1: -1_000 }, GEHT_AUF]);
  }, 120_000);

  it("nimmt einen Beleg, der vor dem ersten Tag entstand, wenn die Zahlung danach abgeschlossen ist", async () => {
    const w = welt({ buchungen: [kauf("b1", -1_000, 5), kauf("b2", -2_000, 3)], belege: [beleg(1, "b1", 7), beleg(2, "b2", 40)] });
    await einrichten(w, 6);
    expect(await belege()).toEqual({ r1: "b1", r2: "b2" });
  }, 120_000);

  it.each([
    ["403", "Datei"],
    ["Schnittstelle", "Missing scope"],
    ["http", "sichere Adresse"],
  ])(
    "holt die übrigen Belege, wenn eine Datei scheitert (%s), und versucht sie beim nächsten Mal wieder",
    async (art, text) => {
      const w = welt({
        buchungen: [kauf("b1", -1_000, 4), kauf("b2", -2_000, 3), kauf("b3", -3_000, 2)],
        belege: [beleg(1, "b1", 4), beleg(2, "b2", 3), beleg(3, "b3", 2)],
      });
      const { antwort } = w.schnittstelle;
      w.schnittstelle.antwort = async (anfrage) => {
        if (art === "403" && anfrage.url.includes("/dateien/r1")) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
        if (art === "Schnittstelle" && anfrage.url.includes("/receipts/r1"))
          return Response.json({ error: { type: "FORBIDDEN", message: "Missing scope" } }, { status: 403 });
        const r = await antwort(anfrage);
        if (art !== "http" || !anfrage.url.includes("/receipts/r1")) return r;
        return new Response((await r.text()).replace('"url":"https:', '"url":"http:'), r);
      };
      const erster = await einrichten(w, 6);
      expect(erster.messages.join(" ")).toMatch(new RegExp(`2 neue Belege.*${text}`));
      expect(erster.messages.join(" ")).toContain("der nächste Abruf versucht es wieder");
      expect(await belege()).toEqual({ r2: "b2", r3: "b3" });
      expect((await w.abrufen()).messages.join(" ")).toContain("der nächste Abruf versucht es wieder");
      w.schnittstelle.antwort = antwort;
      expect((await w.abrufen()).messages.join(" ")).toContain("1 neuer Beleg");
      expect(await belege()).toEqual({ r1: "b1", r2: "b2", r3: "b3" });
    },
    120_000,
  );

  it("holt den Beleg auch, wenn das Guthaben den Kauf belegt und niemand etwas entschieden hat", async () => {
    const w = welt({});
    await w.verbinden(6, MIT_BELEGEN);
    await w.abrufen();
    w.dazu(kauf("b1", -1_000, 0, w.eben()));
    w.a.belege.push({ ...beleg(1, "b1", 0), createdAt: w.eben().settledAt });
    expect(await w.abrufen()).toMatchObject({ error: null, added: 1 });
    expect([(await w.karte()).entschieden, await belege()]).toEqual([[], { r1: "b1" }]);
  }, 120_000);

  it("hängt den Beleg nach einer berichtigten Entscheidung an die Ausgabe, füllt ihn aus ihr vor und löst ihn von einem Eingang", async () => {
    const w = welt({ buchungen: [kauf("b1", -1_000, 4)], belege: [beleg(1, "b1", 4)] });
    await w.verbinden(6, MIT_BELEGEN);
    await w.abrufen();
    await w.entscheideUndRufeAb({ b1: 1_000 });
    // Als Eingang gelesen, gibt es keine Ausgabe zu belegen
    expect(await belege()).toEqual({ r1: null });
    await w.entscheideUndRufeAb({ b1: -1_000 });
    expect(await belege()).toEqual({ r1: "b1~1" });
    const felder = async () => (await sql`select supplier_name as name, document_date::text as tag, gross::int as brutto, updated_at from documents`)[0]!;
    const gefuellt = await felder();
    expect(gefuellt).toMatchObject({ name: "Shop b1", tag: tagVor(4), brutto: 1_000 });
    await w.abrufen();
    expect(await felder()).toEqual(gefuellt);
    await w.entscheideUndRufeAb({ b1: 1_000 });
    expect(await belege()).toEqual({ r1: null });
  }, 120_000);

  it("lässt dieselbe Datei beim ersten Kauf und nennt es beim zweiten", async () => {
    const w = welt({
      buchungen: [kauf("b1", -1_000, 4), kauf("b2", -1_000, 3)],
      belege: [beleg(1, "b1", 4, jpeg(7)), beleg(2, "b2", 3, jpeg(7))],
    });
    await einrichten(w, 6);
    expect(await belege()).toMatchObject({ r1: "b1", r2: expect.stringContaining("hängt schon an einem anderen Umsatz") });
  }, 120_000);

  it("nimmt Notizen mit Emoji an der Schnittstelle und mit Steuerzeichen, auch wenn sie erst später dazukommen", async () => {
    const w = welt({ buchungen: [kauf("b1", -1_000, 4, { note: `${"a".repeat(299)}😀 Rest` }), kauf("b2", -100, 3, { note: "Notiz\u0000mit NUL" })] });
    expect(await einrichten(w, 6, { belege: false })).toMatchObject({ error: null, added: 2, complete: true });
    w.a.buchungen[0]!.note = "Kundentermin";
    expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);
});
