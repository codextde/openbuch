import { describe, expect, it } from "vitest";
import { BelegdateiFehler, BelegdateiZuGross } from "./belegdatei.ts";
import { entscheideKarten, type KartenLage, LESARTEN } from "./karten-lesart.ts";
import { type PleoAttrappe, pleoAttrappe, pleoFetch, PLEO_FIRMA, type PleoTestbuchung } from "./pleo-attrappe.ts";
import { pleoBewegung, pleoKarten } from "./pleo-richtung.ts";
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

const OFFEN: KartenLage = { lesarten: LESARTEN, vorzeichen: true, antworten: new Map() };
/** `unterschied`: was alle Buchungen am Guthaben änderten; ohne ist es das erste, in dem sie schon steckten */
const entscheide = async (a: PleoAttrappe, lage: Partial<KartenLage> = {}, unterschied?: number) => {
  const karten = pleoKarten(await gelesen(a));
  const lauf = unterschied === undefined ? { erste: karten, neue: [] } : { erste: [], neue: karten };
  const abschnitte = { ...lauf, offene: [], unterschied: unterschied === undefined ? null : { offene: 0, alle: unterschied } };
  const { lesarten, betraege } = entscheideKarten(abschnitte, { ...OFFEN, vorzeichen: a.vorzeichen !== "ohne", ...lage });
  return { lesarten, betraege: Object.fromEntries(betraege) };
};
const summe = (buchungen: readonly PleoTestbuchung[]) => buchungen.reduce((s, b) => s + b.wirkung, 0);

describe("Richtung der Beträge bei Pleo", () => {
  const wirkungen = Object.fromEntries(ALLTAG.map((b) => [b.id, b.wirkung]));

  it.each(["minus", "plus"] as const)("liest dieselben Umsätze, wenn Pleo Abgänge mit „%s“ nennt", async (vorzeichen) => {
    const a = pleoAttrappe({ vorzeichen, buchungen: ALLTAG });
    expect(await entscheide(a, {}, summe(ALLTAG))).toEqual({ lesarten: [vorzeichen], betraege: wirkungen });
    // Belegt ein späterer Kauf die Lesart, gilt sie auch für alles davor
    expect(await entscheide(a, { lesarten: [vorzeichen] })).toEqual({ lesarten: [vorzeichen], betraege: wirkungen });
  });

  it("nimmt ohne Vorzeichen die Art der Buchung, lässt ältere Käufe aber offen, weil eine Erstattung genauso aussieht", async () => {
    const buchungen = [buchung("load", "WALLET/LOAD", 9_000), buchung("k", "CARD_PURCHASE/ONLINE", -500), buchung("n", "NEUES/ETWAS", -700)];
    const a = pleoAttrappe({ vorzeichen: "ohne", buchungen });
    expect((await entscheide(a, { lesarten: ["art"] })).betraege).toEqual({ load: 9_000 });
    const bekannte = pleoAttrappe({ vorzeichen: "ohne", buchungen: buchungen.slice(0, 2) });
    expect(await entscheide(bekannte, {}, 8_500)).toEqual({ lesarten: ["art"], betraege: { load: 9_000, k: -500 } });
  });

  it("liest eine Aufladung mit dem Vorzeichen eines Abgangs nicht gegen ihre Art", async () => {
    const a = pleoAttrappe({ buchungen: [buchung("storno", "WALLET/LOAD", -50_000), ALLTAG[1]!] });
    expect((await entscheide(a, { lesarten: ["minus"] })).betraege).toEqual({ b2: -1_190 });
    expect((await entscheide(a, { lesarten: ["minus"] }, -51_190)).betraege).toEqual({ storno: -50_000, b2: -1_190 });
  });

  it("übernimmt nichts, solange eine unlesbare Buchung das Guthaben mitbewegt oder eine fehlt", async () => {
    const buchungen = [ALLTAG[1]!, buchung("x", "CARD_PURCHASE/ONLINE", -100, { waehrung: "SEK" })];
    expect((await entscheide(pleoAttrappe({ buchungen }), {}, -1_200)).betraege).toEqual({});
    expect((await entscheide(pleoAttrappe({ buchungen: ALLTAG }), {}, summe(ALLTAG) - 400)).betraege).toEqual({});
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
    const karten = pleoKarten(await gelesen(pleoAttrappe({ buchungen })));
    expect(karten.map((b) => [b.id, b.tag])).toEqual([
      ["n9", "2026-08-01"],
      ["n3", "2026-07-03"],
      ["n4", "2026-07-03"],
      ["n1", "2026-07-01"],
      ["n2", "2026-06-30"],
    ]);
    expect(karten.flatMap((b) => b.hinweis || [])).toEqual([
      "Pleo nennt die Art „NEUES/ETWAS“, die OpenBuch nicht kennt.",
      "Pleo nennt für diese Buchung keinen Betrag in Euro (SEK).",
    ]);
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
