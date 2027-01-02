import { describe, expect, it } from "vitest";
import { BelegdateiFehler, BelegdateiZuGross } from "./belegdatei.ts";
import { type Entscheidung, kartenFrage } from "./karten-lesart.ts";
import { type PleoAttrappe, pleoAttrappe, pleoFetch, PLEO_FIRMA, type PleoTestbuchung } from "./pleo-attrappe.ts";
import { pleoBewegung, pleoEntscheide, pleoKarten, type PleoLage } from "./pleo-richtung.ts";
import { pleoClient } from "./pleo.ts";
import { pspLieferung } from "./psp-lieferung.ts";

const client = (a: PleoAttrappe) => pleoClient({ zugang: a.schluessel, fetch: pleoFetch(a), sleep: async () => {} });
const buchung = (id: string, familie: string, betrag: number, teile: Partial<PleoTestbuchung> = {}): PleoTestbuchung => {
  const [family = "", subFamily = null] = familie.split("/");
  return { id, family, subFamily, wirkung: betrag, settledAt: "2026-07-03T10:00:00Z", ...teile };
};
const ZEITRAUM = { von: "2026-07-01", bis: "2026-07-31" };
const gelesen = async (a: PleoAttrappe) => client(a).abgeschlossene(PLEO_FIRMA, ZEITRAUM.von);

const ALLTAG = [
  buchung("b1", "WALLET/LOAD", 50_000),
  buchung("b2", "CARD_PURCHASE/ONLINE", -1_190, { haendler: "Büro Lindner", note: "Papier  für\nden Drucker" }),
  buchung("b3", "CARD_PURCHASE/IN_STORE", 1_190, { haendler: "Büro Lindner" }),
  buchung("b4", "CARD_PURCHASE/ATM", -5_000, { original: { currency: "USD", minors: -5_612 } }),
  buchung("b5", "CARD_PURCHASE", 300, { haendler: "Hotel am See" }),
  buchung("b6", "PLEO_INVOICE/PLEO_INVOICE", -3_900),
  buchung("b7", "OVERDRAFT/FEE", -990),
  buchung("b8", "WALLET/UNLOAD", -10_000),
  buchung("b9", "REIMBURSEMENT/REIMBURSEMENT_TO_EMPLOYEE", -2_500),
];

const LEER = {
  antworten: {},
  einzeln: new Map(),
  uebernommen: new Map<string, number>(),
  belegt: false,
  neu: new Set<string>(),
  unterschied: null,
  proben: [],
};
const entscheide = async (a: PleoAttrappe, lage: Partial<PleoLage>, einzelnOffen?: Set<string>) => {
  const karten = pleoKarten(await gelesen(a));
  const ergebnis = pleoEntscheide(karten, { ...LEER, lesart: null, ...lage }, einzelnOffen);
  return { karten, ...ergebnis, kurz: kurz(ergebnis.entscheidungen) };
};
/** Betrag und Beleg einer gebuchten, sonst was der Buchung fehlt */
const kurz = (e: ReadonlyMap<string, Entscheidung>) =>
  Object.fromEntries(
    [...e].map(([id, x]) => [id, x.ergebnis === "gebucht" ? `${x.betrag} ${x.beleg}` : x.ergebnis === "wartet" ? `wartet ${x.braucht}` : x.ergebnis]),
  );

describe("Richtung der Beträge", () => {
  it.each(["minus", "plus"] as const)("liest dieselben Umsätze, wenn Pleo Abgänge mit „%s“ nennt", async (vorzeichen) => {
    const a = pleoAttrappe({ vorzeichen, buchungen: ALLTAG });
    expect(kartenFrage(pleoKarten(await gelesen(a)))).toMatchObject({
      vorausgewaehlt: true,
      belegt: vorzeichen,
      antworten: [{ lesart: vorzeichen, dagegen: 0 }, {}],
    });
    const {
      entscheidungen,
      belegt,
      frage,
      kurz: k,
    } = await entscheide(a, { lesart: vorzeichen, antworten: { [`CARD_PURCHASE/ ${vorzeichen === "minus" ? "ohne" : "mit"} Minus`]: 1 } });
    expect([belegt, frage]).toEqual([true, null]);
    expect([...entscheidungen].map(([id, e]) => [id, e.ergebnis === "gebucht" && e.betrag])).toEqual(
      expect.arrayContaining(ALLTAG.map((b) => [b.id, b.wirkung])),
    );
    expect([k.b1, k.b2, k.b3, k.b5, k.b6]).toEqual(["50000 art", "-1190 lesart", "1190 lesart", "300 antwort", "-3900 art"]);
  });

  it("übernimmt ohne Antwort nur, was seine Art belegt; die übrigen warten", async () => {
    const { kurz: k, frage } = await entscheide(pleoAttrappe({ buchungen: ALLTAG }), {});
    expect(k).toMatchObject({ b1: "50000 art", b2: "wartet lesart", b3: "wartet lesart", b5: "wartet lesart", b7: "-990 art" });
    expect(frage).toMatchObject({ anlass: "" });
    // Widersprechen sich schon die Arten, belegt keine etwas
    const umgekehrt = pleoAttrappe({ buchungen: [ALLTAG[0]!, buchung("x", "WALLET/LOAD", -70), ALLTAG[1]!] });
    expect((await entscheide(umgekehrt, {})).kurz).toEqual({ b1: "wartet lesart", x: "wartet lesart", b2: "wartet lesart" });
  });

  it("braucht ohne Vorzeichen für jeden Kauf das Guthaben oder eine eigene Antwort", async () => {
    const buchungen = [buchung("load", "WALLET/LOAD", 200_000), buchung("k1", "CARD_PURCHASE/ONLINE", -5_000), buchung("e", "CARD_PURCHASE/ONLINE", 30_000)];
    const a = pleoAttrappe({ vorzeichen: "ohne", buchungen });
    const neu = new Set(["k1", "e"]);
    const gemischt = await entscheide(a, { lesart: "ohne", neu, unterschied: 25_000 });
    expect([gemischt.kurz, gemischt.frage]).toEqual([{ load: "200000 art", k1: "wartet einzeln", e: "wartet einzeln" }, null]);
    const einzeln = new Map([
      ["k1", { richtung: -1 as const, unterschied: null }],
      ["e", { richtung: 1 as const, unterschied: null }],
    ]);
    expect((await entscheide(a, { lesart: "ohne", einzeln })).kurz).toMatchObject({ k1: "-5000 antwort", e: "30000 antwort" });
    // Gingen alle hinaus oder kamen alle herein, ist das die einzige Erklärung
    expect((await entscheide(a, { lesart: "ohne", neu, unterschied: -35_000 })).kurz).toMatchObject({ k1: "-5000 guthaben", e: "-30000 guthaben" });
    expect((await entscheide(a, { lesart: "ohne", neu: new Set(["e"]), unterschied: 30_000 })).kurz).toMatchObject({
      k1: "wartet einzeln",
      e: "30000 guthaben",
    });
  });

  it("prüft die Antworten zu einzelnen Buchungen an dem, was sie zusammen am Guthaben änderten", async () => {
    const a = pleoAttrappe({ vorzeichen: "ohne", buchungen: [buchung("k1", "CARD_PURCHASE/ONLINE", -5_000), buchung("e", "CARD_PURCHASE/ONLINE", 30_000)] });
    const { proben } = await entscheide(a, { lesart: "ohne", neu: new Set(["k1", "e"]), unterschied: 25_000 });
    expect(proben).toEqual([{ rest: 25_000, ids: expect.arrayContaining(["k1", "e"]) }]);
    const mit = (k1: 1 | -1 | null, e: 1 | -1 | null, teile: Partial<PleoLage> = {}) => {
      const einzeln = new Map(
        [["k1", k1] as const, ["e", e] as const].flatMap(([id, richtung]) => (richtung ? [[id, { richtung, unterschied: null }] as const] : [])),
      );
      return entscheide(a, { lesart: "ohne", proben, einzeln, ...teile });
    };
    expect(await mit(-1, 1)).toMatchObject({ kurz: { k1: "-5000 guthaben", e: "30000 guthaben" }, proben: [] });
    expect(await mit(-1, null)).toMatchObject({ kurz: { k1: "-5000 antwort", e: "wartet einzeln" }, proben });
    const falsch = await mit(-1, -1);
    expect(falsch).toMatchObject({ kurz: { k1: "wartet einzeln", e: "wartet einzeln" }, proben });
    expect(falsch.entscheidungen.get("e")).toMatchObject({ grund: "Deine Antwort passt nicht dazu, wie sich das Guthaben verändert hat." });
    expect(await mit(null, -1)).toMatchObject({ kurz: { k1: "wartet einzeln", e: "wartet einzeln" } });
    // Erklärt keine Richtung das Guthaben, gilt die Antwort, und der Unterschied wird genannt
    expect(await mit(-1, 1, { proben: [{ rest: 24_000, ids: ["k1", "e"] }] })).toMatchObject({
      kurz: { k1: "-5000 antwort", e: "30000 antwort" },
      unerklaert: -1_000,
      proben: [],
    });
  });

  it("nimmt auch bei belegter Lesart keine Antwort an, der das Guthaben widerspricht", async () => {
    const a = pleoAttrappe({ buchungen: [buchung("k1", "CARD_PURCHASE/ONLINE", -5_000)] });
    const { kurz: k, proben } = await entscheide(a, { lesart: "minus", belegt: true, neu: new Set(["k1"]), unterschied: 5_000 });
    expect([k, proben]).toEqual([{ k1: "wartet einzeln" }, [{ rest: 5_000, ids: ["k1"] }]]);
    const mit = (richtung: 1 | -1) => entscheide(a, { lesart: "minus", belegt: true, proben, einzeln: new Map([["k1", { richtung, unterschied: null }]]) });
    expect((await mit(-1)).kurz).toEqual({ k1: "wartet einzeln" });
    expect((await mit(1)).kurz).toEqual({ k1: "5000 guthaben" });
  });

  it("fragt wieder, sobald die erste Aufladung der Antwort widerspricht, und lässt alles warten, was an ihr hängt", async () => {
    const a = pleoAttrappe({ vorzeichen: "plus", buchungen: [ALLTAG[1]!, buchung("load", "WALLET/LOAD", 50_000)] });
    const { kurz: k, frage } = await entscheide(a, { lesart: "minus", neu: new Set(["load", "b2"]) });
    expect([k, frage?.anlass]).toEqual([{ load: "wartet lesart", b2: "wartet lesart" }, "Neue Buchungen von Pleo passen nicht zur bestätigten Richtung."]);
  });

  it("stellt eine belegte Lesart wegen einer einzelnen Buchung nicht infrage, sondern fragt nach deren Art", async () => {
    const a = pleoAttrappe({ buchungen: [ALLTAG[1]!, buchung("storno", "WALLET/LOAD", -50_000)] });
    const lage = { lesart: "minus" as const, belegt: true, neu: new Set(["storno", "b2"]), unterschied: -51_190 };
    const { kurz: k, frage, entscheidungen } = await entscheide(a, lage);
    expect([k, frage]).toEqual([{ storno: "wartet art", b2: "-1190 lesart" }, null]);
    expect(entscheidungen.get("storno")).toMatchObject({ grund: "„Aufladung vom Bankkonto“ kommt hier mit Minus. Das passt nicht zur bestätigten Richtung." });
    expect((await entscheide(a, { ...lage, antworten: { "WALLET/LOAD mit Minus": -1 } })).kurz).toMatchObject({ storno: "-50000 antwort" });
    expect((await entscheide(a, { ...lage, antworten: { "WALLET/LOAD mit Minus": 0 } })).kurz).toMatchObject({ storno: "ausgelassen" });
  });
});

describe("Probe am Guthaben", () => {
  const kaeufe = [buchung("k1", "CARD_PURCHASE/ONLINE", -50_000), buchung("k2", "CARD_PURCHASE/ONLINE", -20_000)];
  const neu = new Set(["k1", "k2", "x"]);

  it("belegt Umsätze und Lesart, wenn der Unterschied auf den Cent stimmt", async () => {
    const { kurz: k, belegt, unerklaert } = await entscheide(pleoAttrappe({ buchungen: kaeufe }), { lesart: "minus", neu, unterschied: -70_000 });
    expect([k, belegt, unerklaert]).toEqual([{ k1: "-50000 guthaben", k2: "-20000 guthaben" }, true, 0]);
  });

  it("übernimmt nach einer falschen Antwort nichts, auch wenn eine unlesbare Buchung das Guthaben mitbewegt", async () => {
    const a = pleoAttrappe({ buchungen: [...kaeufe, buchung("x", "CARD_PURCHASE/ONLINE", -100, { waehrung: "SEK" })] });
    const { kurz: k, frage, belegt } = await entscheide(a, { lesart: "plus", neu, unterschied: -70_010 });
    expect([k, belegt]).toEqual([{ k1: "wartet lesart", k2: "wartet lesart", x: "wartet hand" }, false]);
    expect(frage!.anlass).toContain("Das ergeben die neuen Buchungen so nicht.");
  });

  it("bietet nach einer umgekehrten Änderung die widerlegte Lesart nicht mehr an", async () => {
    const { kurz: k, frage } = await entscheide(pleoAttrappe({ buchungen: kaeufe }), { lesart: "plus", neu, unterschied: -70_000 });
    expect([k, frage]).toEqual([
      { k1: "wartet lesart", k2: "wartet lesart" },
      { anlass: "Das Guthaben bei Pleo hat sich andersherum verändert als die Umsätze.", nur: ["minus", "ohne"] },
    ]);
  });

  it("nennt bei belegter Lesart, was offen bleibt, und fragt einzeln nach, wenn das Guthaben genau andersherum lief", async () => {
    const a = pleoAttrappe({ buchungen: kaeufe });
    expect(await entscheide(a, { lesart: "minus", belegt: true, neu, unterschied: -74_000 })).toMatchObject({
      ...{ kurz: { k1: "-50000 lesart", k2: "-20000 lesart" }, unerklaert: -4_000, frage: null },
    });
    expect((await entscheide(a, { lesart: "minus", belegt: true, neu, unterschied: 70_000 })).kurz).toEqual({ k1: "wartet einzeln", k2: "wartet einzeln" });
    // Ohne Antwort bleibt es dabei, auch wenn der nächste Abruf nichts Neues bringt
    expect((await entscheide(a, { lesart: "minus", belegt: true, unterschied: 0 }, new Set(["k1"]))).kurz).toEqual({
      k1: "wartet einzeln",
      k2: "-20000 lesart",
    });
  });

  it("merkt, dass eine Buchung fehlt, auch vor der Antwort und wenn andere warten", async () => {
    const a = pleoAttrappe({ buchungen: kaeufe });
    expect(await entscheide(a, { neu, unterschied: -70_000 })).toMatchObject({ luecke: false });
    expect(await entscheide(a, { neu, unterschied: -74_000 })).toMatchObject({ luecke: true });
    expect(await entscheide(a, { unterschied: -4_000 })).toMatchObject({ luecke: true, unerklaert: -4_000, frage: { anlass: "" } });
    const ohne = pleoAttrappe({ vorzeichen: "ohne", buchungen: kaeufe });
    expect(await entscheide(ohne, { lesart: "ohne", neu, unterschied: -30_000 })).toMatchObject({ luecke: false, kurz: { k1: "wartet einzeln" } });
    expect(await entscheide(ohne, { lesart: "ohne", neu, unterschied: -74_000 })).toMatchObject({ luecke: true });
  });

  it("nimmt eine unbekannte Art nur mit Beleg: bewegt sie das Guthaben, steht sie im Konto, sonst fragt OpenBuch", async () => {
    const a = pleoAttrappe({
      buchungen: [kaeufe[0]!, buchung("x", "NEUES/ETWAS", -700), buchung("o", "BILL_INVOICE_PAYMENT/BILL_INVOICE_PAYMENT_RECEIVED", -900)],
    });
    const alle = new Set(["k1", "x", "o"]);
    expect((await entscheide(a, { lesart: "minus", neu: alle, unterschied: -51_600 })).kurz).toEqual({
      k1: "-50000 guthaben",
      x: "-700 guthaben",
      o: "-900 guthaben",
    });
    expect((await entscheide(a, { lesart: "minus", neu: alle, unterschied: -50_900 })).kurz).toEqual({
      k1: "-50000 guthaben",
      x: "wartet art",
      o: "-900 guthaben",
    });
    const { kurz: k, entscheidungen } = await entscheide(a, { lesart: "minus", belegt: true });
    expect(k).toEqual({ k1: "-50000 lesart", x: "wartet art", o: "wartet art" });
    expect([...entscheidungen.values()].flatMap((e) => (e.ergebnis === "wartet" ? e.grund : []))).toEqual([
      "Pleo nennt die Art „NEUES/ETWAS“, die OpenBuch nicht kennt.",
      "Pleo beschreibt bei „Rechnungszahlung“ nicht, in welche Richtung das Geld geht.",
    ]);
  });

  it("lässt stehen, was schon im Konto steht", async () => {
    const { kurz: k } = await entscheide(pleoAttrappe({ buchungen: kaeufe }), { lesart: "minus", uebernommen: new Map([["k1", 50_000]]) });
    expect(k).toEqual({ k1: "50000 lesart", k2: "-20000 lesart" });
  });
});

describe("Pleo", () => {
  it("nennt Händler, Notiz und Betrag in der Währung des Kaufs und trennt Erstattung, Gebühr und Auszahlung", async () => {
    const betraege = new Map(ALLTAG.map((b) => [b.id, b.wirkung]));
    const bewegungen = pleoKarten(await gelesen(pleoAttrappe({ buchungen: ALLTAG }))).map((b) => pleoBewegung(b, betraege.get(b.id)!));
    const { batch, statement } = pspLieferung({
      ...{ provider: "pleo" as const, name: "Pleo", accountId: PLEO_FIRMA, dateFrom: ZEITRAUM.von, dateTo: ZEITRAUM.bis },
      ...{ fetchedAt: "2026-08-01T10:00:00.000Z", bewegungen, unklar: [] },
    });
    expect(statement.transactions.map((t) => [t.bankReference, t.type, t.counterpartyName, t.purpose.replaceAll("\u00a0", " ")])).toEqual([
      ["b1", "Korrektur", "Pleo", "Aufladung vom Bankkonto"],
      ["b2", "Zahlung", "Büro Lindner", "Kartenzahlung · Papier für den Drucker"],
      ["b3", "Erstattung", "Büro Lindner", "Kartenzahlung, erstattet"],
      ["b4", "Zahlung", "Pleo", "Bargeldabhebung · 56,12 USD"],
      ["b5", "Rückbelastung", "Hotel am See", "Kartenzahlung, rückabgewickelt"],
      ["b6", "Zahlung", "Pleo", "Rechnung von Pleo"],
      ["b7", "Gebühr", "Pleo", "Gebühr · Überziehungsrahmen"],
      ["b8", "Auszahlung", "Pleo", "Auszahlung aufs Bankkonto"],
      ["b9", "Zahlung", "Pleo", "Auslagen erstattet"],
    ]);
    expect(batch.movements[1]).toMatchObject({
      references: { providerReference: "b2", eventCode: "CARD_PURCHASE/ONLINE" },
      sourceTimestamp: "2026-07-03T10:00:00Z",
    });
  });

  it("zeigt Unbekanntes und Fremdwährung, übergeht Auslagen und bucht am deutschen Tag", async () => {
    const buchungen = [
      buchung("n1", "CARD_PURCHASE/ONLINE", -100, { settledAt: "2026-06-30T22:30:00Z" }),
      buchung("n2", "CARD_PURCHASE/ONLINE", -100, { settledAt: "2026-06-30T21:30:00Z" }),
      buchung("n3", "NEUES/ETWAS", -100),
      buchung("n4", "CARD_PURCHASE/ONLINE", -100, { waehrung: "SEK" }),
      buchung("n5", "OUT_OF_POCKET", -100),
      buchung("n6", "BILL_INVOICE", -100),
      buchung("n7", "CARD_PURCHASE/ONLINE", -100, { status: "COMPLETED_EXTERNALLY" }),
      buchung("n8", "CARD_PURCHASE/ONLINE", 0),
      buchung("n9", "CARD_PURCHASE/KIOSK", -700, { settledAt: "2026-07-31T22:30:00Z" }),
    ];
    const { karten, entscheidungen } = await entscheide(pleoAttrappe({ buchungen }), { lesart: "minus" });
    expect(karten.map((b) => [b.id, b.tag])).toEqual([
      ["n9", "2026-08-01"],
      ["n3", "2026-07-03"],
      ["n4", "2026-07-03"],
      ["n1", "2026-07-01"],
      ["n2", "2026-06-30"],
    ]);
    expect(entscheidungen.get("n4")).toEqual({ ergebnis: "wartet", braucht: "hand", grund: "Pleo nennt für eine Buchung keinen Betrag in Euro (SEK)." });
  });

  it("blättert alle Seiten durch und hört auf, wenn Pleo immer dieselbe Stelle nennt", async () => {
    const viele = Array.from({ length: 230 }, (_, i) => buchung(`v${i}`, "CARD_PURCHASE/ONLINE", -1 - i));
    const a = pleoAttrappe({ buchungen: viele });
    expect(new Set((await gelesen(a)).map((b) => b.id)).size).toBe(230);
    expect(a.anfragen).toHaveLength(3);
    expect(await client(a).neueste(PLEO_FIRMA, 50)).toHaveLength(50);
    expect(a.anfragen).toHaveLength(4);
    // Die Anleitung zum Blättern zeigt die Angaben eine Ebene tiefer als das Datenmodell
    const pageInfo = { hasNextPage: true, hasPreviousPage: false, startCursor: "cursor123", endCursor: "cursor456", total: "120" };
    const endlos = (async () => Response.json({ data: [], pagination: { pageInfo } })) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "x", fetch: endlos }).abgeschlossene(PLEO_FIRMA, ZEITRAUM.von)).rejects.toThrow("Pleo nennt kein Ende der Liste.");
  });

  it("zählt eine Buchung einmal, die beim Blättern auf zwei Seiten stand, und hält eine volle Seite ohne Angabe nicht für die letzte", async () => {
    const a = pleoAttrappe({ buchungen: Array.from({ length: 150 }, (_, i) => buchung(`v${i}`, "CARD_PURCHASE/ONLINE", -1 - i)) });
    // let: Zwischen den Seiten kommt vorn eine dazu, und die Stelle zählt Zeilen
    let seite = 0;
    const verschoben = (async (adresse: string, init?: RequestInit) => {
      const antwort = await pleoFetch(a)(adresse, init);
      if (++seite === 1) a.buchungen.push(buchung("neu", "CARD_PURCHASE/ONLINE", -7, { settledAt: "2026-07-04T10:00:00Z" }));
      return antwort;
    }) as unknown as typeof fetch;
    const liste = await pleoClient({ zugang: a.schluessel, fetch: verschoben }).abgeschlossene(PLEO_FIRMA, ZEITRAUM.von);
    expect([liste.length, new Set(liste.map((b) => b.id)).size]).toEqual([150, 150]);
    const ohneAngabe = (async (adresse: string, init?: RequestInit) => {
      const { data } = (await (await pleoFetch(a)(adresse, init)).json()) as { data: unknown[] };
      return Response.json({ data, pagination: {} });
    }) as unknown as typeof fetch;
    const still = pleoClient({ zugang: a.schluessel, fetch: ohneAngabe });
    await expect(still.abgeschlossene(PLEO_FIRMA, ZEITRAUM.von)).rejects.toThrow("ob nach dieser Seite noch etwas kommt");
    expect(await still.neueste(PLEO_FIRMA, 100)).toHaveLength(100);
  });

  it("meldet sich mit dem Schlüssel als Benutzername an und nennt ihn in keinem Fehler", async () => {
    const a = pleoAttrappe({ guthaben: 1_234 });
    expect(await client(a).firma()).toBe(PLEO_FIRMA);
    expect(await client(a).guthaben(PLEO_FIRMA)).toEqual({ currency: "EUR", value: 1_234 });
    const falsch = pleoClient({ zugang: "geheim-falsch", fetch: pleoFetch(a) });
    await expect(falsch.firma()).rejects.toMatchObject({ status: 401, message: "Zugriff abgelehnt: Invalid API key" });
    const plaudert = ((_: string, init: RequestInit) =>
      Promise.resolve(
        Response.json({ error: { type: "X", message: `geheim-falsch ${new Headers(init.headers).get("authorization")}` } }, { status: 400 }),
      )) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "geheim-falsch", fetch: plaudert }).firma()).rejects.toThrow("HTTP 400: … Basic …");
    const gruppe = (async () => Response.json({ resource: "urn:pleo:organization:1" })) as unknown as typeof fetch;
    await expect(pleoClient({ zugang: "x", fetch: gruppe }).firma()).rejects.toThrow("zu keiner einzelnen Firma");
  });

  it("holt Belege seit einem Zeitpunkt, die Datei ohne Schlüssel und eine fehlende Quelle als gespeicherte Datei", async () => {
    const beleg = (id: string, createdAt: string, ohneQuelle = false) => ({
      id,
      buchung: "b2",
      createdAt,
      mimeType: "application/pdf",
      bytes: new Uint8Array([1, 2, 3]),
      ohneQuelle,
    });
    const a = pleoAttrappe({ buchungen: ALLTAG, belege: [beleg("r1", "2026-07-01T10:00:00Z"), beleg("r2", "2026-07-04T10:00:00Z", true)] });
    const neu = await client(a).belege(PLEO_FIRMA, "2026-07-02T00:00:00Z");
    expect(neu.map((b) => b.id)).toEqual(["r2"]);
    const frisch = await client(a).beleg(neu[0]!);
    expect([...(await client(a).datei(frisch.url, 3))]).toEqual([1, 2, 3]);
    await expect(client(a).datei(frisch.url, 2)).rejects.toBeInstanceOf(BelegdateiZuGross);
    await expect(client(a).datei("http://dateien.example/r2", 3)).rejects.toThrow("keine sichere Adresse");
    // Ein Fehler der Datei ist keiner der Schnittstelle: Die übrigen Belege kommen trotzdem
    const gesperrt = pleoClient({ zugang: a.schluessel, fetch: pleoFetch(a), dateiFetch: async () => new Response("", { status: 403 }) });
    await expect(gesperrt.datei(frisch.url, 3)).rejects.toBeInstanceOf(BelegdateiFehler);
  });
});
