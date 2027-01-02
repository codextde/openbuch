import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, attrappenEinhaengen, aufladung, firmaAnlegen, GEHT_AUF, kauf, pleoWelt, pliantBuchung, pliantWelt, tagVor } from "./test-karten.ts";

/*
 * Ein Zufall am Guthaben belegt die falsche Lesart, oder eine falsche Entscheidung geht zufällig auf: Sobald das Guthaben es anders
 * zeigt, liest OpenBuch alles neu, was nur daran hing. Die Folgen stammen aus der dritten Prüfung des Abrufs.
 */

describe.skipIf(!testDatabaseUrl)("Ersetzte Lesart und fremde Umsätze (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let belege: typeof import("../belege/index.ts");
  let sql: postgres.Sql;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    bank = await import("../bank/index.ts");
    belege = await import("../belege/index.ts");
    attrappenEinhaengen(psp);
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  const welt = (teile: Parameters<typeof pleoWelt>[2] = {}) => pleoWelt(psp, sql, { guthaben: 100_000, ...teile });
  type Welt = ReturnType<typeof welt>;
  const geladen = (w: Welt, id: string, betrag: number) => ({ ...aufladung(id, betrag, 0), ...w.eben() });
  /** Ein Kauf je Abruf, Guthaben und Liste im selben Augenblick */
  const einzeln = async (w: Welt, kaeufe: Record<string, number>) => {
    for (const [id, betrag] of Object.entries(kaeufe)) {
      w.dazu(kauf(id, betrag, 0, w.eben()));
      await w.abrufen();
    }
  };
  const wahr = (w: Welt) => Object.fromEntries(w.a.buchungen.map((b) => [b.id, b.wirkung]));

  it("liest nach einem stornierten Kauf, der dem Guthaben nachhing, alles neu, was die falsche Lesart ins Konto brachte", async () => {
    const w = welt({ buchungen: [kauf("p1", -3_000, 4), kauf("p2", -7_000, 3), kauf("p3", -1_250, 2)] });
    await w.verbindeUndRufeAb(6);
    w.a.guthaben -= 5_000;
    expect((await w.abrufen()).messages.join(" ").replaceAll("\u00a0", " ")).toContain("50,00 € Differenz erklärt keine Buchung");
    // Der Kauf steht jetzt in der Liste, seine Erstattung schon im Guthaben: +50,00 „passt“ zu -50,00
    w.a.guthaben += 5_000;
    w.a.buchungen.push(kauf("a", -5_000, 0, w.eben()));
    await w.abrufen();
    w.a.buchungen.push(kauf("storno", 5_000, 0, w.eben()));
    await w.abrufen();
    w.dazu(geladen(w, "load", 90_000));
    await w.abrufen();
    expect([await w.umsaetze(), (await w.anfang()).at(-1)]).toMatchObject([{ p1: 3_000, a: 5_000, storno: -5_000 }, [tagVor(7), 88_750]]);
    await einzeln(w, { c: -210, d: -330, f: -440 });
    expect([await w.umsaetze(), (await w.anfang()).at(-1), await w.vergleich()]).toEqual([wahr(w), [tagVor(7), 111_250], GEHT_AUF]);
    expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
  }, 120_000);

  it("kommt auch auf jede Richtung, wenn das Guthaben automatisch um denselben Betrag aufgefüllt wurde", async () => {
    const w = welt({ guthaben: 200_000, buchungen: [kauf("p1", -3_000, 4), kauf("p2", -7_000, 3)] });
    await w.verbindeUndRufeAb(6);
    w.a.guthaben -= 12_340;
    await w.abrufen();
    w.a.guthaben += 12_340;
    w.a.buchungen.push(kauf("a", -12_340, 0, w.eben()));
    await w.abrufen();
    w.a.buchungen.push(geladen(w, "auf", 12_340));
    await w.abrufen();
    await einzeln(w, { c: -210, d: -330, f: -440 });
    expect([await w.umsaetze(), (await w.anfang()).at(-1), await w.vergleich()]).toEqual([wahr(w), [tagVor(7), 210_000], GEHT_AUF]);
  }, 120_000);

  it("schlägt bei Gleichstand nichts vor und dreht vertauschte Entscheidungen, deren Summe stimmte, sobald die Lesart belegt ist", async () => {
    const w = welt({ vorzeichen: "plus" });
    await w.verbindeUndRufeAb(6);
    w.dazu(kauf("k1", -5_000, 0, w.eben()), kauf("erst", 5_000, 0, w.eben()));
    await w.abrufen();
    expect(await w.wartend()).toEqual([["abschnitt", 0, { k1: null, erst: null }]]);
    expect(await w.entscheideUndRufeAb({ k1: 5_000, erst: -5_000 })).toMatchObject({ added: 2, complete: true });
    w.dazu(geladen(w, "load", 900), kauf("k2", -100, 0, w.eben()));
    await w.abrufen();
    expect([await w.umsaetze(), await w.vergleich()]).toEqual([wahr(w), GEHT_AUF]);
  }, 120_000);

  it("nennt die Differenz, wenn vor dem Abruf schon andere Umsätze im Konto standen, bis jemand den Anfangsbestand einträgt", async () => {
    const konto = await bank.createProviderAccount(ACTOR, { name: "Pleo von Hand", provider: "pleo" });
    for (const [tage, amount] of [
      [10, 50_000],
      [9, -700],
    ] as const)
      await bank.umsatzEintragen(ACTOR, { id: crypto.randomUUID(), bankAccountId: konto.id, bookingDate: tagVor(tage), amount, counterpartyName: "Von Hand" });
    const w = welt({ guthaben: 47_000, buchungen: [kauf("b1", -300, 3)] });
    await w.verbindeUndRufeAb(6);
    expect(await w.kontoId()).toBe(konto.id);
    await w.entscheideUndRufeAb({ b1: -300 });
    for (const _ of [1, 2]) {
      const text = (await w.abrufen()).messages.join(" ").replaceAll("\u00a0", " ");
      expect(text).toContain("Pleo nennt 470,00 €, OpenBuch kommt auf 490,00 €. 20,00 € Differenz erklärt keine Buchung.");
    }
    expect(await w.karte()).toMatchObject({ anfangFehlt: true, differenz: -2_000 });
    await bank.updateAccount(ACTOR, { id: konto.id, name: "Pleo von Hand", anfangsbestand: { stichtag: tagVor(11), betrag: -2_000 } });
    expect([await w.karte(), await w.vergleich()]).toMatchObject([{ anfangFehlt: false, anfangVonHand: true }, GEHT_AUF]);
  }, 120_000);

  describe("Beleg von Hand verbunden", () => {
    const jpeg = (n: number) => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]), filename: `beleg-${n}.jpg` });
    const verbinde = async (kontoId: string, betrag: number, n: number) => {
      const [umsatz] = await sql`select id from bank_transactions where bank_account_id = ${kontoId} and amount = ${betrag}`;
      return (await belege.ladeBelegZumUmsatz(ACTOR, umsatz!.id, jpeg(n))).id;
    };
    const haengtAn = async (documentId: string) =>
      (
        await sql`select t.amount::int as betrag from openbuch_beleg_umsatz u join bank_transactions t on t.id = u.transaction_id where u.document_id = ${documentId}`
      ).map((z) => z.betrag);

    it("zieht bei Pleo auch ohne Belegabruf mit um", async () => {
      const w = welt();
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("x", -950, 0, { ...w.eben(), waehrung: "SEK" }));
      await w.abrufen();
      await w.entscheideUndRufeAb({ x: -900 });
      const beleg = await verbinde(await w.kontoId(), -900, 1);
      await w.entscheideUndRufeAb({ x: -950 });
      expect([await haengtAn(beleg), await w.vergleich()]).toEqual([[-950], GEHT_AUF]);
    }, 120_000);

    it("zieht bei Pliant mit um", async () => {
      const buchungen = [pliantBuchung(1, "BILL_PAYMENT/TOPUP", 100_000, 4), pliantBuchung(2, "TRANSACTION/PURCHASE", -950, 2, { genannt: -700 })];
      const w = pliantWelt(psp, sql, { buchungen });
      await w.verbindeUndRufeAb(6);
      const { id } = (await w.karte()).wartend[0]!.zeilen[0]!;
      await w.entscheideUndRufeAb({ [id]: -900 });
      const beleg = await verbinde(await w.kontoId(), -900, 2);
      await w.entscheideUndRufeAb({ [id]: -950 });
      expect([await haengtAn(beleg), await w.vergleich()]).toEqual([[-950], GEHT_AUF]);
    }, 120_000);
  });
});
