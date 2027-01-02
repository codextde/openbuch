import { describe, expect, it } from "vitest";
import { PLIANT_KONTO, type PliantAttrappe, pliantAttrappe, pliantBuchungId, pliantFetch, type PliantTestbuchung } from "./pliant-attrappe.ts";
import type { Entscheidung, KartenWissen } from "./karten-lesart.ts";
import { pliantBewegung, pliantEntscheide, type PliantKarte, pliantKarten } from "./pliant-richtung.ts";
import { pliantClient, pliantKette } from "./pliant.ts";

const client = (a: PliantAttrappe, zugang = { clientId: a.clientId, clientSecret: a.clientSecret }) =>
  pliantClient({ zugang, fetch: pliantFetch(a), sleep: async () => {} });
/** Jeder Test mit eigener Client-ID: Das Token merkt sich der Prozess */
const attrappe = (clientId: string, teile: Partial<PliantAttrappe> = {}) => pliantAttrappe({ clientId, ...teile });
const buchung = (nummer: number, art: string, wirkung: number, teile: Partial<PliantTestbuchung> = {}): PliantTestbuchung => ({
  ...{ nummer, art, wirkung, tag: "2026-07-03" },
  ...teile,
});
const abrufen = async (a: PliantAttrappe, von = "2026-07-01", konto = a.konten[0]!.id) => {
  const { buchungen, guthaben } = await client(a).buchungen(pliantKette(await client(a).kartenkonten(), konto), von);
  return { karten: pliantKarten(await client(a).mitUmsaetzen(buchungen)), guthaben };
};
const LEER: KartenWissen = { antworten: {}, einzeln: new Map(), uebernommen: new Map() };
/** Betrag, Gebühr und Beleg einer gebuchten, sonst was der Buchung fehlt */
const kurz = (e: Entscheidung) =>
  e.ergebnis === "gebucht" ? [e.betrag, ...(e.gebuehr ? [e.gebuehr] : []), e.beleg].join(" ") : e.ergebnis === "wartet" ? `wartet ${e.braucht}` : e.ergebnis;
const gebuchte = (karten: PliantKarte[], entscheidungen: ReadonlyMap<string, Entscheidung>) =>
  karten.flatMap((b) => {
    const e = entscheidungen.get(b.id)!;
    return e.ergebnis === "gebucht" ? pliantBewegung(b, e, karten) : [];
  });
const gelesen = async (a: PliantAttrappe, { von, wissen = {} }: { von?: string; wissen?: Partial<KartenWissen> } = {}) => {
  const { karten, guthaben } = await abrufen(a, von);
  const entscheidungen = pliantEntscheide(karten, { ...LEER, ...wissen });
  const gruende = [...entscheidungen.values()].flatMap((e) => (e.ergebnis === "gebucht" ? [] : glatt(e.grund)));
  return { karten, guthaben, entscheidungen, kurz: [...entscheidungen.values()].map(kurz), gruende, bewegungen: gebuchte(karten, entscheidungen) };
};
const glatt = (text: string) => text.replaceAll("\u00a0", " ");

describe("Richtung der Beträge bei Pliant", () => {
  it("belegt die Beispiele der Anleitung am Guthaben: Aufladung hoch, Kauf runter, auch ins Minus", async () => {
    const vorausbezahlt = [buchung(1, "BILL_PAYMENT/TOPUP", 100_000), buchung(2, "TRANSACTION/PURCHASE", -10_000)];
    expect(await gelesen(attrappe("anleitung-1", { buchungen: vorausbezahlt }))).toMatchObject({
      kurz: ["100000 guthaben", "-10000 guthaben"],
      guthaben: 90_000,
    });
    const kredit = [buchung(1, "TRANSACTION/PURCHASE", -10_000), buchung(2, "BILL_PAYMENT/BILL", 10_000)];
    expect(await gelesen(attrappe("anleitung-2", { buchungen: kredit }))).toMatchObject({ kurz: ["-10000 guthaben", "10000 guthaben"], guthaben: 0 });
  });

  it("nimmt die Richtung des Guthabens, welches Vorzeichen und welche Art der Betrag auch trägt", async () => {
    const buchungen = [
      buchung(1, "BILL_PAYMENT/TOPUP", 50_000, { genannt: -50_000 }),
      buchung(2, "BILL_PAYMENT/PAYOUT", -20_000, { genannt: 20_000 }),
      buchung(3, "OTHER", -300, { genannt: 300 }),
      buchung(4, "TRANSACTION/RECHARGE", 1_500),
      buchung(5, "TRANSACTION/PURCHASE", 2_000, { haendler: "Hotel am See" }),
      buchung(6, "TRANSACTION/REFUND", -400),
      buchung(7, "TRANSACTION/NEUES", -100),
    ];
    const { kurz: k, bewegungen } = await gelesen(attrappe("zahlungen", { buchungen }));
    expect(k).toEqual([50_000, -20_000, -300, 1_500, 2_000, -400, -100].map((b) => `${b} guthaben`));
    expect(bewegungen.slice(4).map((b) => [b.kind, b.text])).toEqual([
      ["refund", "Kartenzahlung, gutgeschrieben"],
      ["adjustment", "Kartenzahlung, erstattet, andersherum"],
      ["adjustment", "Buchung der Art „TRANSACTION/NEUES“"],
    ]);
  });

  it("bucht eine Währungsgebühr getrennt, wenn das Guthaben um sie zusätzlich sinkt, und nennt sie sonst nur", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -1_021, { gebuehr: { wert: 21, extra: true }, original: { value: -1_090, currency: "USD" } }),
      buchung(2, "TRANSACTION/PURCHASE", -1_021, { gebuehr: { wert: 21, extra: false } }),
    ];
    const { bewegungen, guthaben } = await gelesen(attrappe("gebuehr", { buchungen }));
    expect([guthaben, bewegungen.map((b) => [b.betrag, b.gebuehr, glatt(b.text)])]).toEqual([
      -2_042,
      [
        [-1_000, -21, "Kartenzahlung · 10,90 USD"],
        [-1_021, 0, "Kartenzahlung · Währungsgebühr 0,21 €"],
      ],
    ]);
  });

  it("lässt eine Buchung warten, die das Guthaben nicht ergibt, auch nach einer Antwort zu ihrer Art; die übrigen gehen weiter", async () => {
    const buchungen = [
      buchung(1, "BILL_PAYMENT/TOPUP", 1_000_000),
      buchung(3, "EXTERNAL_TRANSFER", -501_000, { genannt: 500_000 }),
      buchung(4, "TRANSACTION/PURCHASE", -700),
    ];
    const a = attrappe("krumm", { buchungen });
    const id = pliantBuchungId({ nummer: 3 });
    const nachAntwort = await gelesen(a, { wissen: { antworten: { "EXTERNAL_TRANSFER/ ohne Minus": 1 } } });
    expect([nachAntwort.kurz, nachAntwort.gruende]).toEqual([
      ["1000000 guthaben", "wartet guthaben", "-700 guthaben"],
      ["Pliant nennt für „Überweisung“ 5.000,00 €, dabei änderte sich das Guthaben um -5.010,00 €."],
    ]);
    // Angenommen wird nur, was das Guthaben zeigt, und nur solange es dasselbe zeigt
    const einzeln = (unterschied: number) => ({ wissen: { einzeln: new Map([[id, { richtung: -1 as const, unterschied }]]) } });
    expect((await gelesen(a, einzeln(-501_000))).kurz[1]).toBe("-501000 antwort");
    expect((await gelesen(a, einzeln(-500_500))).kurz[1]).toBe("wartet guthaben");
    expect((await gelesen(a, { wissen: { einzeln: new Map([[id, { richtung: 0, unterschied: -501_000 }]]) } })).kurz[1]).toBe("ausgelassen");
  });

  it("nimmt ohne Guthaben die beschriebene Art, sonst die Antwort zu ihr und ihrem Vorzeichen", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -10_000),
      buchung(2, "TRANSACTION/REFUND", 500),
      buchung(3, "EXTERNAL_TRANSFER", -700, { genannt: 700 }),
      buchung(4, "TRANSACTION/PURCHASE", 900),
      buchung(5, "TRANSACTION/NEUES", -100),
      buchung(6, "TRANSACTION/PURCHASE", -100, { waehrung: "USD" }),
    ];
    const a = attrappe("ohne", { buchungen, ohneGuthaben: true });
    const offen = await gelesen(a);
    expect(offen.kurz).toEqual(["-10000 art", "500 art", "wartet art", "wartet art", "wartet art", "wartet hand"]);
    expect(offen.gruende).toEqual([
      "Pliant beschreibt bei „Überweisung“ nicht, in welche Richtung das Geld geht, und nennt kein Guthaben.",
      "„Kartenzahlung“ kommt hier ohne Minus. Das passt nicht zur Art, und ein Guthaben nennt Pliant nicht.",
      "Pliant nennt die Art „TRANSACTION/NEUES“, die OpenBuch nicht kennt.",
      "Pliant nennt für eine Buchung keinen Betrag in Euro (USD).",
    ]);
    const antworten = { "EXTERNAL_TRANSFER/ ohne Minus": -1, "TRANSACTION/NEUES mit Minus": 0, "TRANSACTION/PURCHASE mit Minus": 1 } as const;
    expect((await gelesen(a, { wissen: { antworten } })).kurz).toEqual(["-10000 art", "500 art", "-700 antwort", "wartet art", "ausgelassen", "wartet hand"]);
  });

  it("lässt stehen, was schon im Konto steht, samt Gebühr", async () => {
    const a = attrappe("bekannt", {
      buchungen: [buchung(1, "TRANSACTION/PURCHASE", -1_021, { gebuehr: { wert: 21, extra: true } }), buchung(2, "OTHER", 50, { genannt: -60 })],
    });
    const uebernommen = new Map([
      [pliantBuchungId({ nummer: 1 }), -1_000],
      [pliantBuchungId({ nummer: 2 }), 50],
    ]);
    const einzeln = new Map([[pliantBuchungId({ nummer: 2 }), { richtung: 1 as const, unterschied: 50 }]]);
    expect((await gelesen(a, { wissen: { uebernommen, einzeln } })).kurz).toEqual(["-1000 -21 guthaben", "50 guthaben"]);
  });
});

describe("Pliant", () => {
  it("nennt Händler und Notiz und übergeht Kartenprüfungen über 0", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -1_190, { haendler: "Büro Lindner", kommentar: "Papier  für\nden Drucker" }),
      buchung(2, "TRANSACTION/STATUS_INQUIRY", 0),
      buchung(5, "BILL_PAYMENT/DIRECT_DEBIT_REVERSAL", -400, { tag: "2026-08-01" }),
    ];
    const { bewegungen } = await gelesen(attrappe("arten", { buchungen }));
    expect(bewegungen).toMatchObject([
      {
        ...{ id: pliantBuchungId({ nummer: 1 }), kind: "payment", tag: "2026-07-03", name: "Büro Lindner", text: "Kartenzahlung · Papier für den Drucker" },
        referenzen: { eventCode: "TRANSACTION/PURCHASE" },
      },
      { kind: "fee", tag: "2026-08-01", betrag: -400 },
    ]);
  });

  it("verbindet eine Erstattung mit ihrem Kauf, auch wenn der vor dem Zeitraum liegt", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -900, { tag: "2026-06-01" }),
      buchung(2, "TRANSACTION/PURCHASE", -500),
      buchung(3, "TRANSACTION/REFUND", 500, { zu: 2 }),
      buchung(4, "TRANSACTION/CHARGEBACK", 900, { zu: 1 }),
    ];
    const { bewegungen } = await gelesen(attrappe("bezug", { buchungen }));
    const bezug = bewegungen.map((b) => b.referenzen?.relatedEventId);
    expect(bezug).toEqual([undefined, pliantBuchungId({ nummer: 2 }), expect.stringMatching(/5001$/)]);
  });

  it("findet eine nachgetragene Buchung mit altem Tag und hält eine volle Seite ohne Angabe nicht für die letzte", async () => {
    const viele = Array.from({ length: 700 }, (_, i) => buchung(i, "TRANSACTION/PURCHASE", -1, { tag: "2026-06-01" }));
    const a = attrappe("nachtrag", {
      buchungen: [...viele, buchung(900, "TRANSACTION/PURCHASE", -25, { tag: "2026-06-20" }), buchung(901, "TRANSACTION/PURCHASE", -30)],
    });
    const kette = pliantKette(await client(a).kartenkonten(), PLIANT_KONTO);
    const { buchungen } = await client(a).buchungen(kette, "2026-06-10", "2026-07-01");
    expect(buchungen.map((b) => [b.bookingDate, b.vorher])).toEqual([
      ["2026-06-20", -700],
      ["2026-07-03", -725],
    ]);
    const ohneAngabe = (async (adresse: string, init?: RequestInit) => {
      const antwort = await pliantFetch(a)(adresse, init);
      if (!adresse.includes("/account-entries")) return antwort;
      return Response.json({ data: ((await antwort.json()) as { data: unknown[] }).data });
    }) as unknown as typeof fetch;
    const still = pliantClient({ zugang: { clientId: a.clientId, clientSecret: a.clientSecret }, fetch: ohneAngabe });
    await expect(still.buchungen(kette, "2026-06-10")).rejects.toThrow("ob nach dieser Seite noch etwas kommt");
  });

  it("prüft die erste Buchung des Zeitraums gegen die davor und blättert alles durch", async () => {
    const davor = Array.from({ length: 150 }, (_, i) => buchung(i, "TRANSACTION/PURCHASE", -10, { tag: "2026-06-01" }));
    const im = Array.from({ length: 1_100 }, (_, i) => buchung(200 + i, "TRANSACTION/PURCHASE", -1, { haendler: `H${i}` }));
    const a = attrappe("viele", { buchungen: [...davor, ...im] });
    const { kurz: k, bewegungen, guthaben } = await gelesen(a);
    expect([new Set(k), bewegungen.length, new Set(bewegungen.map((b) => b.name)).size, guthaben]).toEqual([new Set(["-1 guthaben"]), 1_100, 1_100, -2_600]);
    expect(a.anfragen.filter((p) => p.endsWith("/account-entries"))).toHaveLength(3);
    expect(a.anfragen.filter((p) => p.endsWith("/transactions/details"))).toHaveLength(11);
    // Ohne Buchungen im Zeitraum gilt der Stand der letzten davor
    expect(await gelesen(a, { von: "2026-07-20" })).toMatchObject({ bewegungen: [], guthaben: -2_600 });
  });

  it("liest ein abgelöstes Konto samt Nachfolger als eines", async () => {
    const [alt, neu] = ["3fa85f64-5717-4562-b3fc-0000000000aa", "3fa85f64-5717-4562-b3fc-0000000000bb"];
    const a = attrappe("abgeloest", {
      konten: [
        { id: neu, name: "Hauptkonto", supersedes: alt },
        { id: alt, name: "Hauptkonto alt", status: "SUPERSEDED", supersededBy: neu },
        { id: PLIANT_KONTO, name: "Reisen" },
      ],
      buchungen: [
        buchung(1, "BILL_PAYMENT/TOPUP", 5_000, { konto: alt }),
        buchung(2, "OTHER", -5_000, { konto: alt }),
        buchung(3, "OTHER", 5_000, { konto: neu }),
        buchung(4, "TRANSACTION/PURCHASE", -900, { konto: neu }),
        buchung(5, "TRANSACTION/PURCHASE", -1, { konto: PLIANT_KONTO }),
      ],
    });
    const konten = await client(a).kartenkonten();
    expect([alt, neu].map((id) => pliantKette(konten, id).map((k) => k.id))).toEqual([
      [alt, neu],
      [alt, neu],
    ]);
    expect([pliantKette(konten, PLIANT_KONTO).length, pliantKette(konten, "gibt-es-nicht")]).toEqual([1, []]);
    const { karten, guthaben } = await abrufen(a, "2026-07-01", alt);
    expect([[...pliantEntscheide(karten, LEER).values()].map(kurz), guthaben]).toEqual([["5000", "-5000", "5000", "-900"].map((b) => `${b} guthaben`), 4_100]);
  });

  it("holt ein Token für alle Abfragen und ein neues, wenn Pliant es zurückzieht", async () => {
    const a = attrappe("token", { buchungen: [buchung(1, "TRANSACTION/PURCHASE", -100)] });
    const anmeldungen = () => a.anfragen.filter((p) => p.endsWith("/oauth/token")).length;
    await abrufen(a);
    await abrufen(a);
    expect(anmeldungen()).toBe(1);
    a.token.length = 0;
    await client(a).probe((await client(a).kartenkonten())[0]!);
    expect(anmeldungen()).toBe(2);
  });

  it("nennt den Grund einer Ablehnung, aber weder Secret noch Token", async () => {
    const a = attrappe("ablehnung", { rechte: ["financial-accounts:read"], buchungen: [buchung(1, "TRANSACTION/PURCHASE", -100)] });
    await expect(client(a, { clientId: a.clientId, clientSecret: "falsch-falsch" }).kartenkonten()).rejects.toMatchObject({
      ...{ status: 401, message: "Anmeldung abgelehnt: Unauthorized" },
    });
    const [konto] = await client(a).kartenkonten();
    await expect(client(a).probe(konto!)).rejects.toMatchObject({
      ...{ status: 403, message: "Zugriff abgelehnt: INSUFFICIENT_PERMISSION, Missing scope spend:read" },
    });
    const plaudert = (status: number) =>
      (async (_: string, init: RequestInit) => Response.json({ error: "x", error_description: String(init.body) }, { status })) as unknown as typeof fetch;
    const zugang = { clientId: "plaudert", clientSecret: "streng-geheim" };
    await expect(pliantClient({ zugang, fetch: plaudert(400) }).kartenkonten()).rejects.toThrow(/^Anmeldung abgelehnt: (?!.*streng-geheim)/);
    await expect(pliantClient({ zugang, fetch: plaudert(429) }).kartenkonten()).rejects.toThrow(/^Zu viele Anmeldungen: /);
  });
});
