import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, attrappenEinhaengen, aufladung, firmaAnlegen, GEHT_AUF, kauf, pleoWelt, tagVor } from "./test-karten.ts";

/*
 * Richter ist das Guthaben, gegen Postgres: was es belegt, was wartet, falsche Entscheidungen und ihre Berichtigung bei Pleo. Viele
 * Fälle stammen aus den Prüfungen des Abrufs.
 */

const neues = (id: string, betrag: number, tage: number, teile = {}) => kauf(id, betrag, tage, { family: "NEUES", subFamily: "ETWAS", ...teile });
const ohneUnterart = (id: string, betrag: number, tage: number, teile = {}) => kauf(id, betrag, tage, { subFamily: null, ...teile });
const SEK = { waehrung: "SEK" };

describe.skipIf(!testDatabaseUrl)("Guthaben als Richter bei Pleo (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    bank = await import("../bank/index.ts");
    attrappenEinhaengen(psp);
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  const welt = (teile: Parameters<typeof pleoWelt>[2] = {}) => pleoWelt(psp, sql, { guthaben: 100_000, ...teile });

  describe("Was das Guthaben belegt", () => {
    it.each(["minus", "plus"] as const)(
      "liest ohne Nachfrage, sobald ein Kauf die Lesart belegt, und damit auch die älteren (%s)",
      async (vorzeichen) => {
        const w = welt({ vorzeichen, buchungen: [kauf("b1", -1_000, 4), aufladung("load", 5_000, 3), kauf("erst", 300, 2)] });
        expect(await w.verbindeUndRufeAb(6)).toMatchObject({ error: null, added: 0, complete: false });
        // Mit Minus sprechen zwei Lesarten gleich stark: Dann gibt es nur einen Vorschlag, wo sie dasselbe sagen
        expect(await w.wartend()).toEqual([
          ["erste", null, vorzeichen === "minus" ? { b1: null, load: 5_000, erst: null } : { b1: -1_000, load: 5_000, erst: 300 }],
        ]);
        w.dazu(kauf("b2", -500, 0, w.eben()));
        // Ein Kauf ohne Minus geht hinaus, weil es alle Abgänge tun oder weil es ein Kauf ist: Das entscheidet erst die Aufladung
        expect(await w.abrufen()).toMatchObject(vorzeichen === "minus" ? { added: 4, complete: true } : { added: 1, complete: false });
        w.dazu(aufladung("load2", 900, 0));
        expect(await w.abrufen()).toMatchObject({ error: null, added: vorzeichen === "minus" ? 1 : 4, complete: true });
        expect(await w.umsaetze()).toEqual({ b1: -1_000, load: 5_000, erst: 300, b2: -500, load2: 900 });
        expect([await w.anfang(), await w.vergleich()]).toEqual([[[tagVor(7), 95_700]], GEHT_AUF]);
        expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
      },
      120_000,
    );

    it("braucht ohne ältere Buchungen gar keine Entscheidung", async () => {
      const w = welt({ vorzeichen: "ohne" });
      expect(await w.verbindeUndRufeAb(6)).toMatchObject({ error: null, added: 0, complete: true });
      w.dazu(kauf("b1", -1_190, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ error: null, added: 1, complete: true });
      w.dazu(aufladung("load", 900, 0), ohneUnterart("o", -70, 0));
      await w.abrufen();
      expect([await w.umsaetze(), await w.vergleich()]).toMatchObject([{ b1: -1_190 }, { fehlt: 830, differenz: 0, wartend: 2 }]);
      await w.entscheideUndRufeAb({ load: 900, o: -70 });
      expect(await w.vergleich()).toEqual(GEHT_AUF);
    }, 120_000);

    it("bucht eine unbekannte Art, wie das Guthaben sie zeigt, auch gegen eine frühere Entscheidung zur selben Art", async () => {
      const w = welt({ buchungen: [aufladung("load", 5_000, 4), kauf("b1", -1_000, 3), neues("n1", -700, 2)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ load: 5_000, b1: -1_000, n1: -700 });
      // Dieselbe Art kommt herein, der Betrag wieder mit Minus: Genau eine Lesart passt
      w.a.buchungen.push(neues("n2", -300, 0, w.eben()));
      w.a.guthaben += 300;
      expect(await w.abrufen()).toMatchObject({ added: 1, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toMatchObject([{ n1: -700, n2: 300 }, GEHT_AUF]);
      // Steht das Guthaben still, passt keine: Sie wartet, und jeder Abruf sagt es
      w.a.buchungen.push(neues("n3", -300, 0, w.eben()));
      for (const _ of [1, 2]) {
        const ergebnis = await w.abrufen();
        expect(ergebnis).toMatchObject({ added: 0, complete: false });
        expect(ergebnis.messages.join(" ")).toContain("Eine Buchung wartet auf deine Entscheidung");
        expect([await w.wartend(), (await w.vergleich()).fehlt]).toEqual([[["abschnitt", 0, { n3: null }]], 0]);
      }
    }, 120_000);

    it("lässt bei belegter Lesart warten, was sich am Guthaben andersherum zeigt", async () => {
      const w = welt();
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("b1", -1_000, 0, w.eben()));
      await w.abrufen();
      w.a.buchungen.push(kauf("b2", -400, 0, w.eben()));
      w.a.guthaben += 400;
      expect(await w.abrufen()).toMatchObject({ added: 0, complete: false });
      expect(await w.entscheideUndRufeAb({ b2: 400 })).toMatchObject({ added: 1, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ b1: -1_000, b2: 400 }, GEHT_AUF]);
    }, 120_000);

    it("nimmt Buchungen, denen das Guthaben vorauslief oder nachkommt", async () => {
      const w = welt();
      await w.verbindeUndRufeAb(6);
      w.a.guthaben -= 1_000;
      expect((await w.abrufen()).messages.join(" ").replaceAll("\u00a0", " ")).toContain("10,00 € Differenz erklärt keine Buchung");
      w.a.buchungen.push(kauf("vorher", -1_000, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ added: 1, complete: true, messages: [] });
      w.a.buchungen.push(kauf("nachher", -300, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ added: 0, complete: false });
      w.a.guthaben -= 300;
      expect(await w.abrufen()).toMatchObject({ added: 1, complete: true });
      expect(await w.vergleich()).toEqual(GEHT_AUF);
    }, 120_000);

    it("lässt ohne Vorzeichen Kauf und Rückbelastung warten, bis jede entschieden ist, und fragt nach 35 Käufen nur einmal", async () => {
      const kaeufe = Array.from({ length: 35 }, (_, i) => kauf(`k${i}`, -1_000 - i, 1 + (i % 10)));
      const w = welt({ vorzeichen: "ohne", buchungen: [aufladung("load", 200_000, 15), ...kaeufe] });
      await w.verbindeUndRufeAb(20);
      const [gruppe] = (await w.karte()).wartend;
      // Der Vorschlag liest jede nach ihrer Art: Ein Tipp genügt
      expect(await w.entscheideUndRufeAb(Object.fromEntries(gruppe!.zeilen.map((z) => [z.id, z.vorschlag!])))).toMatchObject({ added: 36, complete: true });
      expect([(await w.umsaetze()).load, await w.vergleich()]).toEqual([200_000, GEHT_AUF]);
      w.dazu(kauf("k99", -991, 0, w.eben()), ohneUnterart("rueck", 991, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ added: 0, complete: false });
      await w.entscheideUndRufeAb({ k99: -991 });
      expect((await w.vergleich()).wartend).toBe(2);
      expect(await w.entscheideUndRufeAb({ rueck: 991 })).toMatchObject({ added: 2, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toMatchObject([{ k99: -991, rueck: 991 }, GEHT_AUF]);
    }, 120_000);
  });

  describe("Falsch entschieden", () => {
    it("dreht um, was nur eine falsche Entscheidung ins Konto brachte, sobald das Guthaben die Lesart belegt", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 4), ohneUnterart("o1", -700, 3), neues("n1", -200, 2)] });
      await w.verbindeUndRufeAb(6);
      expect(await w.entscheideUndRufeAb({ b1: 1_000, o1: 700, n1: 200 })).toMatchObject({ added: 3, complete: true });
      expect([await w.anfang(), await w.vergleich()]).toEqual([[[tagVor(7), 98_100]], GEHT_AUF]);
      w.dazu(ohneUnterart("o2", -300, 0, w.eben()), kauf("b2", -20, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ error: null, added: 5, complete: true });
      expect(await w.umsaetze()).toEqual({ b1: -1_000, o1: -700, n1: -200, o2: -300, b2: -20 });
      expect([await w.anfang(), await w.vergleich()]).toEqual([
        [
          [tagVor(7), 98_100],
          [tagVor(7), 101_900],
        ],
        GEHT_AUF,
      ]);
      expect((await w.karte()).entschieden).toEqual([]);
      const danach = await w.abrufen();
      expect(danach).toMatchObject({ error: null, added: 0, complete: true, messages: [] });
      expect((await w.verbindung()).konflikte).toEqual([]);
    }, 120_000);

    it("lässt sich so oft ändern, wie jemand will, und die Gegenzeile bleibt verrechnet", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 2), neues("n1", -700, 2)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: 1_000, n1: 700 });
      for (const richtung of [-1, 1, -1]) {
        expect(await w.entscheideUndRufeAb({ b1: richtung * 1_000, n1: richtung * 700 })).toMatchObject({ error: null, added: 2, complete: true });
        expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ b1: richtung * 1_000, n1: richtung * 700 }, GEHT_AUF]);
      }
      expect(await w.entscheideUndRufeAb({ b1: 0 })).toMatchObject({ error: null, added: 0, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ n1: -700 }, GEHT_AUF]);
      const [paar] = await sql`select id, transaction_id, counter_transaction_id from bank_neutralizations limit 1`;
      await expect(
        sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, reverses_id, note, created_by) values (${paar!.transaction_id}, ${paar!.counter_transaction_id}, ${paar!.id}, 'x', 'x')`,
      ).rejects.toThrow("ändere dazu deine Entscheidung");
    }, 120_000);

    it("nimmt Ausgelassenes aus dem ersten Guthaben später nur so, wie die belegte Lesart es liest", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 3)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: 0 });
      w.dazu(kauf("b2", -500, 0, w.eben()));
      await w.abrufen();
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ b2: -500 }, GEHT_AUF]);
      // Verkehrt herum eingetragen, glichen sich Umsatz und Anfangsbestand aus, und niemand merkte es
      await w.entscheideUndRufeAb({ b1: 1_000 });
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ b1: -1_000, b2: -500 }, GEHT_AUF]);
    }, 120_000);

    it("lässt sich berichtigen, bevor der Anfangsbestand feststeht", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 3), kauf("x", -10, 2, SEK)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: 1_000 });
      await w.entscheideUndRufeAb({ b1: -1_000 });
      expect([await w.umsaetze(), await w.anfang(), await w.vergleich()]).toEqual([{ b1: -1_000 }, [], { fehlt: null, differenz: 0, wartend: 1 }]);
      await w.entscheideUndRufeAb({ x: 0 });
      expect([await w.anfang(), await w.vergleich()]).toEqual([[[tagVor(7), 101_000]], GEHT_AUF]);
    }, 120_000);

    it("verschiebt beim Berichtigen späterer Buchungen den Anfangsbestand nicht und nennt, was offen bleibt, bis es eingetragen ist", async () => {
      const w = welt();
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("k1", -5_000, 0, w.eben()), kauf("x", -10, 0, { ...w.eben(), ...SEK }));
      expect(await w.abrufen()).toMatchObject({ added: 0, complete: false });
      expect(await w.wartend()).toEqual([["abschnitt", -5_010, { k1: -5_000, x: -10 }]]);
      const falsch = await w.entscheideUndRufeAb({ k1: 5_000, x: 0 });
      expect([falsch.messages.join(" ").replaceAll("\u00a0", " "), await w.vergleich()]).toEqual([
        expect.stringContaining("100,10 € Differenz erklärt keine Buchung"),
        { fehlt: -10_010, differenz: -10_010, wartend: 0 },
      ]);
      await w.entscheideUndRufeAb({ k1: -5_000 });
      expect([await w.umsaetze(), await w.anfang(), await w.vergleich()]).toEqual([
        { k1: -5_000 },
        [[tagVor(7), 100_000]],
        { fehlt: -10, differenz: -10, wartend: 0 },
      ]);
      expect((await w.abrufen()).messages.join(" ")).toContain("Differenz erklärt keine Buchung");
      await w.trageEin(-10, "Kauf in Schweden");
      expect(await w.vergleich()).toEqual(GEHT_AUF);
      const [zeile] = await sql`select purpose from bank_transactions where bank_account_id = ${await w.kontoId()} and amount = -10`;
      expect(zeile!.purpose).toBe("Kauf in Schweden · von Hand eingetragen");
      // Danach zählt wieder nur das Guthaben
      w.dazu(kauf("k2", -300, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ added: 1, complete: true, messages: [] });
      expect(await w.vergleich()).toEqual(GEHT_AUF);
    }, 120_000);

    it("nennt eine zweite falsche Entscheidung neben einer unlesbaren Buchung bei jedem Abruf", async () => {
      const w = welt({ buchungen: [kauf("erst", 1_000, 4)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ erst: -1_000 });
      w.dazu(kauf("k1", -50_000, 0, w.eben()), kauf("k2", -20_000, 0, w.eben()), kauf("x", -10, 0, { ...w.eben(), ...SEK }));
      await w.abrufen();
      await w.entscheideUndRufeAb({ k1: 50_000, k2: 20_000, x: 0 });
      for (const _ of [1, 2]) {
        expect((await w.abrufen()).messages.join(" ")).toContain("1.400,10");
        expect(await w.vergleich()).toEqual({ fehlt: -140_010, differenz: -140_010, wartend: 0 });
      }
      // Ein Kauf für sich belegt die Lesart: Alles nur Entschiedene wird danach gelesen
      w.dazu(kauf("k3", -400, 0, w.eben()));
      await w.abrufen();
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([
        { erst: 1_000, k1: -50_000, k2: -20_000, k3: -400 },
        { fehlt: -10, differenz: -10, wartend: 0 },
      ]);
    }, 120_000);

    it("lässt vertauschte Entscheidungen berichtigen, auch wenn die Summe stimmte", async () => {
      const w = welt({ vorzeichen: "ohne" });
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("k1", -5_000, 0, w.eben()), kauf("e1", 5_000, 0, w.eben()));
      await w.abrufen();
      expect(await w.entscheideUndRufeAb({ k1: 5_000, e1: -5_000 })).toMatchObject({ added: 2, complete: true });
      expect((await w.karte()).entschieden.map((z) => z.id).toSorted()).toEqual(["e1", "k1"]);
      await w.entscheideUndRufeAb({ k1: -5_000, e1: 5_000 });
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ k1: -5_000, e1: 5_000 }, GEHT_AUF]);
    }, 120_000);

    it("nennt den zugeordneten Umsatz, lässt alles stehen und liest neu, sobald er frei ist", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 4), kauf("b2", -2_000, 3), kauf("e", 1_000, 2)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: 1_000, b2: 2_000, e: -1_000 });
      const umsatz = async (id: string) =>
        (await sql`select id from bank_transactions where bank_reference = ${id} and bank_account_id = ${await w.kontoId()}`)[0]!.id as string;
      const [b1, e] = [await umsatz("b1"), await umsatz("e")];
      await bank.neutralizeTransactions(ACTOR, { transactionId: b1, counterTransactionId: e, note: "hebt sich auf" });
      const ergebnis = await w.entscheideUndRufeAb({ b1: -1_000, b2: -2_000, e: 1_000 });
      expect(ergebnis).toMatchObject({ error: null, added: 0 });
      expect(ergebnis.messages.join(" ")).toContain("2 Umsätze stehen anders im Konto als entschieden");
      expect((await w.karte()).imWeg).toEqual([
        { transactionId: b1, tag: tagVor(4), name: "Shop b1", betrag: 1_000, grund: "verrechnet" },
        { transactionId: e, tag: tagVor(2), name: "Shop e", betrag: -1_000, grund: "verrechnet" },
      ]);
      expect(await w.umsaetze()).toEqual({ b2: 2_000 });
      const [verrechnung] = await sql`select id from bank_neutralizations where transaction_id = ${b1}`;
      await bank.reverseNeutralization(ACTOR, verrechnung!.id);
      expect(await w.abrufen()).toMatchObject({ error: null, added: 3, complete: true });
      expect([await w.umsaetze(), (await w.karte()).imWeg, await w.vergleich()]).toEqual([{ b1: -1_000, b2: -2_000, e: 1_000 }, [], GEHT_AUF]);
    }, 120_000);

    it("nimmt eine Entscheidung mit, die während des Abrufs kommt, und zeigt sie nach neuem Verbinden wieder", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 2)] });
      await w.verbindeUndRufeAb(6);
      const { antwort } = w.schnittstelle;
      // let: lässt den laufenden Abruf weitergehen
      let weiter = () => {};
      const tor = new Promise<void>((fertig) => {
        weiter = fertig;
      });
      const erreicht = new Promise<void>((da) => {
        w.schnittstelle.antwort = async (anfrage) => {
          if (anfrage.url.includes(":search")) {
            da();
            await tor;
          }
          return antwort(anfrage);
        };
      });
      const lauf = w.abrufen();
      await erreicht;
      await w.entscheide({ b1: 1_000 });
      weiter();
      expect(await lauf).toMatchObject({ error: null, added: 1, complete: true });
      await w.trennen();
      await w.verbinden(6);
      expect((await w.karte()).entschieden).toMatchObject([{ id: "b1", vorschlag: 1_000 }]);
      expect(await w.entscheideUndRufeAb({ b1: -1_000 })).toMatchObject({ error: null, added: 1, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toEqual([{ b1: -1_000 }, GEHT_AUF]);
    }, 120_000);
  });

  describe("Was sich nicht erklären lässt", () => {
    it("nennt bei jedem Abruf den Betrag, den keine Buchung erklärt, bis ihn jemand einträgt", async () => {
      const w = welt({ guthaben: 50_000 });
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("b1", -1_190, 0, w.eben()));
      w.a.guthaben -= 300;
      expect(await w.abrufen()).toMatchObject({ added: 0, complete: false });
      expect(await w.wartend()).toEqual([["abschnitt", -1_490, { b1: -1_190 }]]);
      expect(await w.entscheideUndRufeAb({ b1: -1_190 })).toMatchObject({ error: null, added: 1, complete: true });
      for (const _ of [1, 2]) expect((await w.abrufen()).messages.join(" ").replaceAll("\u00a0", " ")).toContain("3,00 € Differenz erklärt keine Buchung");
      await w.trageEin(-200);
      expect(await w.vergleich()).toEqual({ fehlt: -100, differenz: -100, wartend: 0 });
      // Verrechnet: Der eingetragene Betrag lässt sich ändern wie jede Entscheidung
      const [vonHand] = (await w.karte()).entschieden.filter((z) => z.freierBetrag);
      await w.entscheideUndRufeAb({ [vonHand!.id]: -300 });
      expect(await w.vergleich()).toEqual(GEHT_AUF);
      await expect(w.trageEin(-1, "zu früh", tagVor(30))).rejects.toThrow("Wähle einen Tag zwischen");
    }, 120_000);

    it("nimmt den Betrag einer Buchung in fremder Währung von Hand und schlägt vor, was am Guthaben fehlt", async () => {
      const w = welt({ buchungen: [aufladung("load", 500, 4), kauf("x0", -40, 3, SEK)] });
      await w.verbindeUndRufeAb(6);
      w.dazu(kauf("k1", -300, 0, w.eben()));
      await w.abrufen();
      // Was im ersten Guthaben steckte, hält nur den Anfangsbestand auf
      expect([await w.umsaetze(), await w.wartend(), await w.anfang()]).toEqual([{ load: 500, k1: -300 }, [["erste", null, { x0: null }]], []]);
      await w.entscheideUndRufeAb({ x0: 0 });
      expect([await w.anfang(), await w.vergleich()]).toEqual([[[tagVor(7), 99_500]], GEHT_AUF]);
      w.dazu(kauf("x", -1_000, 0, { ...w.eben(), ...SEK }));
      const ergebnis = await w.abrufen();
      expect([ergebnis.added, await w.wartend()]).toEqual([0, [["abschnitt", -1_000, { x: -1_000 }]]]);
      await expect(w.entscheide({ k1: -1 })).rejects.toThrow("Lade die Seite neu");
      expect(await w.entscheideUndRufeAb({ x: -1_000 })).toMatchObject({ added: 1, complete: true });
      expect([await w.umsaetze(), await w.vergleich()]).toMatchObject([{ x: -1_000 }, GEHT_AUF]);
      const [zeile] = await sql`select purpose from bank_transactions where bank_account_id = ${await w.kontoId()} and amount = -1000`;
      expect(zeile!.purpose).toContain("· Betrag von Hand eingetragen");
    }, 120_000);

    it("lässt einen von Hand gesetzten Anfangsbestand stehen und nennt die Differenz", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 3)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: 1_000 });
      await sql`insert into bank_opening_balances (bank_account_id, cutoff, amount, kind, source, decided_by) values (${await w.kontoId()}, ${tagVor(8)}, 99000, 'set', 'eingabe', 'test-user')`;
      expect([await w.karte(), await w.vergleich()]).toMatchObject([{ anfangVonHand: true }, { fehlt: 0 }]);
      const ergebnis = await w.entscheideUndRufeAb({ b1: -1_000 });
      expect(ergebnis.messages.join(" ").replaceAll("\u00a0", " ")).toContain("20,00 € Differenz erklärt keine Buchung");
      expect([(await w.anfang()).at(-1), await w.vergleich()]).toEqual([[tagVor(8), 99_000], { fehlt: 2_000, differenz: 2_000, wartend: 0 }]);
    }, 120_000);
  });

  describe("Nachträge und ein früherer erster Tag", () => {
    it("nennt eine später abgeschlossene Buchung vor dem ersten Tag und nimmt sie, sobald er zurückgeht, ohne sie in den Anfangsbestand zu rechnen", async () => {
      const w = welt({ buchungen: [aufladung("l", 500, 4), kauf("b1", -1_000, 3), kauf("alt", -200, 15), kauf("spaet", -4_000, 9, { status: "PENDING" })] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ l: 500, b1: -1_000 });
      w.a.buchungen[3]!.status = "COMPLETED";
      w.a.guthaben -= 4_000;
      for (const _ of [1, 2]) {
        const ergebnis = await w.abrufen();
        expect([ergebnis.added, ergebnis.messages.join(" ")]).toEqual([0, expect.stringContaining("Liegt vor dem ersten Tag des Abrufs")]);
        expect([(await w.karte()).ohnePlatz.map((z) => [z.id, z.vorschlag]), await w.vergleich()]).toMatchObject([[["spaet", -4_000]], { differenz: 0 }]);
      }
      await w.verbinden(20);
      expect(await w.abrufen()).toMatchObject({ error: null, added: 2, complete: true });
      expect([await w.umsaetze(), await w.anfang(), await w.vergleich()]).toEqual([
        { alt: -200, spaet: -4_000, l: 500, b1: -1_000 },
        [
          [tagVor(7), 100_500],
          [tagVor(21), 100_700],
        ],
        GEHT_AUF,
      ]);
      expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true, messages: [] });
    }, 120_000);

    it("liest beides zusammen richtig, wenn der erste Tag zurückgeht und dabei eine alte Buchung fertig wird", async () => {
      const w = welt({ buchungen: [kauf("b1", -1_000, 3), kauf("alt", -200, 15), kauf("x", -10, 12, SEK), kauf("spaet", -4_000, 9, { status: "PENDING" })] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ b1: -1_000 });
      w.a.buchungen[3]!.status = "COMPLETED";
      w.a.guthaben -= 4_000;
      await w.verbinden(20);
      await w.abrufen();
      // Im neuen Abschnitt wartet noch eine unlesbare: Der alte Anfangsbestand gilt, bis sie entschieden ist
      expect([await w.umsaetze(), await w.wartend(), await w.anfang()]).toEqual([
        { alt: -200, spaet: -4_000, b1: -1_000 },
        [["erste", null, { x: null }]],
        [[tagVor(7), 101_000]],
      ]);
      await w.entscheideUndRufeAb({ x: 0 });
      expect([(await w.anfang()).at(-1), await w.vergleich()]).toEqual([[tagVor(21), 101_200], GEHT_AUF]);
    }, 120_000);

    it("behält den frühesten ersten Tag, wenn er später wieder nach vorn rückt", async () => {
      const w = welt({ buchungen: [aufladung("l", 500, 14), kauf("b1", -1_000, 13), kauf("b2", -200, 5)] });
      await w.verbindeUndRufeAb(20);
      await w.entscheideUndRufeAb({ l: 500, b1: -1_000, b2: -200 });
      await w.verbinden(3);
      w.dazu(kauf("n1", -40, 4), kauf("n2", -50, 0, w.eben()));
      expect(await w.abrufen()).toMatchObject({ error: null, added: 2, complete: true });
      await w.verbinden(20);
      expect(await w.abrufen()).toMatchObject({ error: null, added: 0, complete: true });
      expect([(await w.anfang()).length, await w.vergleich()]).toEqual([1, GEHT_AUF]);
    }, 120_000);

    it("geht nicht hinter Umsätze zurück, die aus einer Datei schon im Konto stehen, und nennt das Übrige", async () => {
      const w = welt({ buchungen: [kauf("uralt", -100, 18), kauf("zwischen", -200, 10), kauf("neu", -300, 3)] });
      await w.verbindeUndRufeAb(6);
      await w.entscheideUndRufeAb({ neu: -300 });
      await sql`with i as (insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped)
          values (${await w.kontoId()}, 'pleo.csv', ${"a".repeat(64)}, 'csv', ${tagVor(15)}, ${tagVor(12)}, 1, 0) returning id, bank_account_id)
        insert into bank_transactions (bank_account_id, import_id, booking_date, amount, currency, counterparty_name, purpose, dedup_hash, bank_reference)
          select bank_account_id, id, ${tagVor(12)}, -700, 'EUR', 'Aus Datei', 'Export', 'datei-1', 'datei' from i`;
      await w.verbinden(20);
      const ergebnis = await w.abrufen();
      expect([ergebnis.error, ergebnis.messages.join(" ")]).toEqual([null, expect.stringContaining("Bis zum Tag davor stehen schon andere Umsätze im Konto")]);
      const [gruppe] = (await w.karte()).wartend;
      if (gruppe) await w.entscheideUndRufeAb({ zwischen: -200 });
      expect(await w.umsaetze()).toEqual({ datei: -700, zwischen: -200, neu: -300 });
      expect((await w.vergleich()).differenz).toBe((await w.vergleich()).fehlt);
    }, 120_000);
  });
});
