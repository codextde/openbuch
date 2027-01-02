import type postgres from "postgres";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { pleoClient } from "@haben/import";
import { PLEO_FIRMA, pleoAntwort, type PleoAttrappe, pleoAttrappe, pleoFetch, type PleoTestbuchung } from "@haben/import/pleo-attrappe";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firmaAnlegen, kartenVerbindung, tagVor, vor } from "./test-karten.ts";

/* Falsche, geänderte und verspätete Antworten zur Richtung bei Pleo, gegen Postgres. Die Fälle stammen aus der Prüfung des Abrufs */

const kauf = (id: string, betrag: number, tage: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => ({
  ...{ id, family: "CARD_PURCHASE", subFamily: "ONLINE", wirkung: betrag, settledAt: vor(tage), haendler: `Shop ${id}` },
  ...teile,
});
const aufladung = (id: string, betrag: number, tage: number) => kauf(id, betrag, tage, { family: "WALLET", subFamily: "LOAD" });

describe.skipIf(!testDatabaseUrl)("Antworten zur Richtung bei Pleo (Postgres)", () => {
  let psp: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  // let: was Pleo gerade liefert
  let pleo: PleoAttrappe = pleoAttrappe();
  let holen: typeof fetch | null = null;
  let verbindung: ReturnType<typeof kartenVerbindung>["verbindung"];
  let karte: ReturnType<typeof kartenVerbindung>["karte"];
  let abrufen: ReturnType<typeof kartenVerbindung>["abrufen"];
  let abgeschlossen: () => string;

  beforeEach(async () => {
    await sql?.end();
    sql = await setupTestDb();
    psp = await import("./index.ts");
    bank = await import("../bank/index.ts");
    holen = null;
    ({ verbindung, karte, abrufen, eben: abgeschlossen } = kartenVerbindung(psp, "pleo"));
    psp.pleoZugriff.client = ({ schluessel }) => pleoClient({ zugang: schluessel, fetch: holen ?? pleoFetch(pleo), sleep: async () => {} });
    await firmaAnlegen(sql);
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  const verbinden = (tage = 6) =>
    psp.speichereVerbindung(ACTOR, {
      ...{ provider: "pleo", name: "Pleo", eingabe: { schluessel: pleo.schluessel }, config: { belege: false }, fetchFrom: tagVor(tage), rhythmus: "taeglich" },
    });
  const bestaetige = (lesart: "minus" | "plus" | "ohne") => psp.bestaetigeRichtung(ACTOR, "pleo", PLEO_FIRMA, lesart);
  const beantworte = (antwort: Parameters<typeof psp.beantworteBuchungen>[3]) => psp.beantworteBuchungen(ACTOR, "pleo", PLEO_FIRMA, antwort);
  /** Was offen im Konto steht, ohne verrechnete Paare */
  const offen = async () =>
    Object.fromEntries(
      (
        await sql`select bank_reference as id, amount::int as betrag, purpose from bank_transactions t where not haben_bank_neutralized(t.id) order by booking_date, bank_reference`
      ).map((u) => [u.id, `${u.betrag} ${u.purpose}`]),
    );
  const eben = () => ({ settledAt: abgeschlossen() });
  /** Neue Buchungen samt ihrer Wirkung auf das Guthaben */
  const kommtDazu = (...buchungen: PleoTestbuchung[]) => {
    pleo.buchungen.push(...buchungen);
    pleo.guthaben += buchungen.reduce((s, b) => s + b.wirkung, 0);
  };

  it("fragt ohne Buchungen nichts und danach nur, was das Guthaben nicht selbst zeigt", async () => {
    pleo = pleoAttrappe({ vorzeichen: "plus", guthaben: 50_000 });
    await verbinden();
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
    expect(await karte()).toMatchObject({ frage: null, wartend: [], inOpenBuch: 50_000 });
    // Beide möglichen Lesarten ergeben dasselbe, und das Guthaben gibt ihnen recht
    kommtDazu(kauf("b1", -1_190, 0, eben()));
    expect(await abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await karte()).toMatchObject({ frage: null, inOpenBuch: 48_810 });
  }, 120_000);

  it("nennt nach der Antwort, was am Guthaben unerklärt bleibt, statt wieder zu fragen", async () => {
    pleo = pleoAttrappe({ guthaben: 50_000 });
    await verbinden();
    await abrufen();
    kommtDazu(kauf("b1", -1_190, 0, eben()));
    pleo.guthaben -= 300;
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    await bestaetige("minus");
    const ergebnis = await abrufen();
    expect(ergebnis).toMatchObject({ error: null, added: 1, complete: true });
    expect(ergebnis.messages.join(" ")).toMatch(/um -3,00\s€ anders verändert/);
    expect(await abrufen()).toMatchObject({ added: 0, messages: [] });
  }, 120_000);

  it("bemerkt eine falsche Antwort am Guthaben, lässt den neuen Kauf warten und dreht nach der richtigen alles um", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 4), kauf("b2", -2_000, 3)] });
    await verbinden();
    await abrufen();
    await bestaetige("plus");
    expect(await abrufen()).toMatchObject({ added: 2, complete: true });
    expect(await offen()).toEqual({ b1: "1000 Kartenzahlung, erstattet", b2: "2000 Kartenzahlung, erstattet" });
    expect(await karte()).toMatchObject({ inOpenBuch: 100_000 });

    kommtDazu(kauf("b3", -500, 0, eben()));
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: false });
    const { frage } = await karte();
    expect([frage!.anlass, frage!.antworten.map((a) => a.lesart)]).toEqual([
      "Das Guthaben bei Pleo hat sich andersherum verändert als die Umsätze.",
      ["minus"],
    ]);
    await expect(bestaetige("plus")).rejects.toThrow("Lade die Seite neu");

    expect(await bestaetige("minus")).toEqual({ hindernisse: [], umgedreht: 2 });
    expect(await offen()).toEqual({ b1: "-1000 Kartenzahlung", b2: "-2000 Kartenzahlung" });
    expect(await abrufen()).toMatchObject({ error: null, added: 1, complete: true });
    expect(await offen()).toMatchObject({ b1: "-1000 Kartenzahlung", b2: "-2000 Kartenzahlung", b3: "-500 Kartenzahlung" });
    expect(await karte()).toMatchObject({ frage: null, wartend: [], guthaben: { betrag: 99_500 }, inOpenBuch: 99_500 });
    expect((await sql`select amount::int as betrag from bank_opening_balances order by created_at`).map((z) => z.betrag)).toEqual([97_000, 103_000]);
    // Der nächste Abruf kennt die umgedrehten Umsätze
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
    expect((await verbindung()).konflikte).toEqual([]);
    const [alt, neu] = await sql`select id from bank_transactions where bank_reference = 'b1' order by created_at`;
    expect(await bank.klaerungView(neu!.id)).toMatchObject({ gedreht: true, previous: { id: alt!.id, amount: 1_000 } });
  }, 120_000);

  it("dreht so oft um, wie die Antwort wechselt, und hebt die Verrechnung mit der Gegenzeile nicht auf", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 2)] });
    await verbinden();
    await abrufen();
    await bestaetige("minus");
    await abrufen();
    for (const [lesart, betrag] of [
      ["plus", 1_000],
      ["minus", -1_000],
      ["plus", 1_000],
      ["minus", -1_000],
    ] as const) {
      expect(await bestaetige(lesart)).toEqual({ hindernisse: [], umgedreht: 1 });
      expect(await offen()).toMatchObject({ b1: expect.stringMatching(new RegExp(`^${betrag} `)) });
      expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
      expect((await karte()).inOpenBuch).toBe(100_000);
    }
    expect(await bestaetige("minus")).toEqual({ hindernisse: [], umgedreht: 0 });
    const [paar] = await sql`select id, transaction_id, counter_transaction_id from bank_neutralizations limit 1`;
    await expect(
      sql`insert into bank_neutralizations (transaction_id, counter_transaction_id, reverses_id, note, created_by) values (${paar!.transaction_id}, ${paar!.counter_transaction_id}, ${paar!.id}, 'x', 'x')`,
    ).rejects.toThrow("ändere dazu die Antwort");
  }, 120_000);

  it("nennt den Umsatz, der im Weg steht, ändert dann nichts und dreht um, sobald er frei ist", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 4), kauf("b2", -2_000, 3), kauf("e", 1_000, 2)] });
    await verbinden();
    await abrufen();
    await bestaetige("plus");
    await abrufen();
    const umsatz = async (id: string) =>
      (await sql`select id from bank_transactions where bank_reference = ${id} order by created_at desc limit 1`)[0]!.id as string;
    await bank.neutralizeTransactions(ACTOR, { transactionId: await umsatz("b1"), counterTransactionId: await umsatz("e"), note: "hebt sich auf" });
    const vorher = await offen();
    const ergebnis = await bestaetige("minus");
    expect(ergebnis).toEqual({
      umgedreht: 0,
      hindernisse: [
        { transactionId: await umsatz("b1"), tag: tagVor(4), name: "Shop b1", betrag: 1_000, grund: "verrechnet" },
        { transactionId: await umsatz("e"), tag: tagVor(2), name: "Shop e", betrag: -1_000, grund: "verrechnet" },
      ],
    });
    expect([await offen(), (await karte()).antworten.lesart!.lesart]).toEqual([vorher, "plus"]);
    const [verrechnung] = await sql`select id from bank_neutralizations`;
    await bank.reverseNeutralization(ACTOR, verrechnung!.id);
    expect(await bestaetige("minus")).toMatchObject({ umgedreht: 3 });
    expect((await karte()).inOpenBuch).toBe(100_000);
  }, 120_000);

  it("fragt ohne Vorzeichen einmal statt endlos, auch wenn die Aufladung älter ist als die neuesten Käufe", async () => {
    const kaeufe = Array.from({ length: 35 }, (_, i) => kauf(`k${i}`, -1_000 - i, 1 + (i % 10)));
    pleo = pleoAttrappe({ vorzeichen: "ohne", guthaben: 100_000, buchungen: [aufladung("load", 200_000, 15), ...kaeufe] });
    await verbinden(20);
    expect(await abrufen()).toMatchObject({ added: 1, complete: false });
    const { frage } = await karte();
    expect(frage!.antworten.map((a) => [a.lesart, a.dagegen])).toEqual([
      ["ohne", 0],
      ["minus", 0],
      ["plus", 1],
    ]);
    expect(frage!.antworten[0]!.zeilen.some((z) => z.text.includes("Aufladung"))).toBe(true);
    await bestaetige("ohne");
    expect(await abrufen()).toMatchObject({ added: 35, complete: true });
    expect(await karte()).toMatchObject({ frage: null, wartend: [], inOpenBuch: 100_000 });
  }, 120_000);

  it("nimmt nach einer falschen Antwort auch dann nichts, wenn eine unlesbare Buchung das Guthaben mitbewegt", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("erstattung", 1_000, 4)] });
    await verbinden();
    await abrufen();
    // Eine Erstattung allein belegt nichts: Keine Antwort ist vorausgewählt
    expect((await karte()).frage).toMatchObject({ vorausgewaehlt: false, belegt: null });
    await bestaetige("plus");
    await abrufen();
    kommtDazu(kauf("k1", -50_000, 0, eben()), kauf("k2", -20_000, 0, eben()), kauf("x", -10, 0, { ...eben(), waehrung: "SEK" }));
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    expect(await offen()).toEqual({ erstattung: "-1000 Kartenzahlung" });
    expect(await karte()).toMatchObject({ frage: { anlass: expect.stringContaining("-700,10") }, wartend: [{ braucht: "hand", anzahl: 1 }] });
    await bestaetige("minus");
    const ergebnis = await abrufen();
    expect(ergebnis).toMatchObject({ added: 2, complete: false });
    expect(ergebnis.messages.join(" ")).toContain("keinen Betrag in Euro (SEK)");
    expect(await offen()).toMatchObject({ erstattung: "1000 Kartenzahlung, erstattet", k1: "-50000 Kartenzahlung", k2: "-20000 Kartenzahlung" });
    // Wer die Buchung auslässt, bekommt den Zeitraum geschlossen; gefragt wird nicht wieder
    await beantworte({ ids: ["x"], richtung: 0 });
    expect(await abrufen()).toMatchObject({ added: 0, complete: true });
    expect((await karte()).wartend).toEqual([]);
  }, 120_000);

  it("lässt ohne Vorzeichen Kauf und Erstattung warten, bis jede ihre Richtung hat, und prüft die Antworten am Guthaben", async () => {
    pleo = pleoAttrappe({ vorzeichen: "ohne", guthaben: 200_000, buchungen: [aufladung("load", 200_000, 5)] });
    await verbinden();
    expect(await abrufen()).toMatchObject({ added: 1, complete: true });
    kommtDazu(kauf("k0", -1_000, 0, eben()));
    // Das Guthaben belegt den ersten Kauf, noch bevor jemand geantwortet hat
    expect(await abrufen()).toMatchObject({ added: 1, complete: true });
    kommtDazu(kauf("k1", -5_000, 0, eben()), kauf("erstattung", 30_000, 0, eben()));
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    await bestaetige("ohne");
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    expect((await karte()).wartend).toMatchObject([{ braucht: "einzeln", anzahl: 2, grund: "Ohne Vorzeichen sieht eine Erstattung aus wie ein Kauf." }]);
    // Keine Antwort schaltet die Probe am Guthaben ab: Beide hinaus ergäben etwas anderes
    await beantworte({ ids: ["k1", "erstattung"], richtung: -1 });
    expect(await abrufen()).toMatchObject({ added: 0, complete: false });
    expect((await karte()).wartend).toMatchObject([
      { braucht: "einzeln", anzahl: 2, grund: expect.stringContaining("passt nicht dazu, wie sich das Guthaben") },
    ]);
    await beantworte({ ids: ["k1"], richtung: -1 });
    await beantworte({ ids: ["erstattung"], richtung: 1 });
    expect(await abrufen()).toMatchObject({ error: null, added: 2, complete: true });
    expect(await offen()).toMatchObject({ k0: "-1000 Kartenzahlung", k1: "-5000 Kartenzahlung", erstattung: "30000 Kartenzahlung, erstattet" });
    expect(await karte()).toMatchObject({ wartend: [], inOpenBuch: 224_000 });
    await expect(beantworte({ ids: ["k0"], richtung: 1 })).rejects.toThrow("schon belegt");
  }, 120_000);

  it("dreht ohne Vorzeichen eine einzelne Buchung um, zu der das Guthaben nichts sagt", async () => {
    pleo = pleoAttrappe({
      vorzeichen: "ohne",
      guthaben: 100_000,
      buchungen: [aufladung("load", 200_000, 5), kauf("k1", -5_000, 4), kauf("erstattung", 30_000, 3)],
    });
    await verbinden();
    await abrufen();
    await bestaetige("ohne");
    expect(await abrufen()).toMatchObject({ added: 2, complete: true });
    expect(await beantworte({ ids: ["erstattung"], richtung: 1 })).toEqual({ hindernisse: [], umgedreht: 1 });
    expect(await offen()).toMatchObject({ k1: "-5000 Kartenzahlung", erstattung: "30000 Kartenzahlung, erstattet" });
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
    expect((await karte()).inOpenBuch).toBe(100_000);
  }, 120_000);

  it("zeigt die alte Antwort nach neuem Verbinden und lässt sie dort ändern", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 2)] });
    await verbinden();
    await abrufen();
    await bestaetige("plus");
    await abrufen();
    await psp.entferneVerbindung(ACTOR, (await verbindung()).id);
    await verbinden();
    expect((await karte()).antworten.lesart).toMatchObject({ lesart: "plus", belegt: false });
    expect(await bestaetige("minus")).toMatchObject({ umgedreht: 1 });
    expect(await abrufen()).toMatchObject({ error: null, added: 0, complete: true });
    expect(await offen()).toEqual({ b1: "-1000 Kartenzahlung" });
  }, 120_000);

  it("verliert keine Antwort, die während eines Abrufs kommt", async () => {
    pleo = pleoAttrappe({ guthaben: 100_000, buchungen: [kauf("b1", -1_000, 2)] });
    await verbinden();
    await abrufen();
    // let: lässt den laufenden Abruf weitergehen
    let weiter = () => {};
    const tor = new Promise<void>((fertig) => {
      weiter = fertig;
    });
    const erreicht = new Promise<void>((da) => {
      holen = (async (adresse: string, init?: RequestInit) => {
        if (adresse.includes(":search")) {
          da();
          await tor;
        }
        return pleoAntwort(pleo, new Request(adresse, init));
      }) as unknown as typeof fetch;
    });
    const lauf = abrufen();
    await erreicht;
    await bestaetige("minus");
    weiter();
    expect(await lauf).toMatchObject({ added: 0 });
    expect(await karte()).toMatchObject({ frage: null, antworten: { lesart: { lesart: "minus" } } });
    expect(await abrufen()).toMatchObject({ error: null, added: 1, complete: true });
  }, 120_000);

  it("fragt nach einer Art, die es nicht kennt, und hält die übrigen nicht auf", async () => {
    pleo = pleoAttrappe({
      guthaben: 100_000,
      buchungen: [aufladung("load", 5_000, 4), kauf("b1", -1_000, 3), kauf("n", -700, 2, { family: "NEUES", subFamily: "ETWAS" })],
    });
    await verbinden();
    await abrufen();
    expect((await karte()).frage!.antworten[0]!.zeilen.map((z) => z.art)).toEqual(["NEUES/ETWAS mit Minus", undefined, undefined]);
    await bestaetige("minus");
    expect(await abrufen()).toMatchObject({ added: 2, complete: true });
    expect(await offen()).toMatchObject({ n: "-700 Buchung der Art „NEUES/ETWAS“" });
    // Die Antwort zur Art lässt sich ändern wie die Lesart
    expect(await beantworte({ art: "NEUES/ETWAS mit Minus", richtung: 1 })).toMatchObject({ umgedreht: 1 });
    expect(await offen()).toMatchObject({ n: "700 Buchung der Art „NEUES/ETWAS“" });
    await expect(beantworte({ art: "NEUES/ETWAS mit Minus", richtung: 0 })).rejects.toThrow("aber nicht auslassen");
  }, 120_000);
});
