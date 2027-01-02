import { describe, expect, it } from "vitest";
import { PLIANT_KONTO, type PliantAttrappe, pliantAttrappe, pliantBuchungId, pliantFetch, type PliantTestbuchung } from "./pliant-attrappe.ts";
import { entscheideKarten, type KartenLage, LESARTEN } from "./karten-lesart.ts";
import { pliantBewegung, pliantKarten } from "./pliant-richtung.ts";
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
const OFFEN: KartenLage = { lesarten: LESARTEN, vorzeichen: true, antworten: new Map() };
/** Was OpenBuch aus dem ersten Abruf macht, in der Reihenfolge der Buchungen; null, wo eine wartet */
const gelesen = async (a: PliantAttrappe, { von, ...lage }: Partial<KartenLage> & { von?: string } = {}) => {
  const { karten, guthaben } = await abrufen(a, von);
  const { betraege } = entscheideKarten({ erste: karten, offene: [], neue: [], unterschied: null }, { ...OFFEN, ...lage });
  return {
    ...{ guthaben, betraege: karten.map((b) => betraege.get(b.id) ?? null), hinweise: karten.flatMap((b) => (b.hinweis ? glatt(b.hinweis) : [])) },
    bewegungen: karten.flatMap((b) => (betraege.has(b.id) ? pliantBewegung(b, betraege.get(b.id)!, karten) : [])),
  };
};
const glatt = (text: string) => text.replaceAll("\u00a0", " ");

describe("Richtung der Beträge bei Pliant", () => {
  it("belegt die Beispiele der Anleitung am Guthaben: Aufladung hoch, Kauf runter, auch ins Minus", async () => {
    const vorausbezahlt = [buchung(1, "BILL_PAYMENT/TOPUP", 100_000), buchung(2, "TRANSACTION/PURCHASE", -10_000)];
    expect(await gelesen(attrappe("anleitung-1", { buchungen: vorausbezahlt }))).toMatchObject({
      betraege: [100_000, -10_000],
      guthaben: 90_000,
    });
    const kredit = [buchung(1, "TRANSACTION/PURCHASE", -10_000), buchung(2, "BILL_PAYMENT/BILL", 10_000)];
    expect(await gelesen(attrappe("anleitung-2", { buchungen: kredit }))).toMatchObject({ betraege: [-10_000, 10_000], guthaben: 0 });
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
    const { betraege, bewegungen } = await gelesen(attrappe("zahlungen", { buchungen }));
    expect(betraege).toEqual([50_000, -20_000, -300, 1_500, 2_000, -400, -100]);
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

  it("lässt eine Buchung warten, die das Guthaben nicht ergibt; die übrigen gehen weiter", async () => {
    const buchungen = [
      buchung(1, "BILL_PAYMENT/TOPUP", 1_000_000),
      buchung(3, "EXTERNAL_TRANSFER", -501_000, { genannt: 500_000 }),
      buchung(4, "TRANSACTION/PURCHASE", -700),
    ];
    const a = attrappe("krumm", { buchungen });
    expect(await gelesen(a)).toMatchObject({
      betraege: [1_000_000, null, -700],
      hinweise: ["Pliant nennt für „Überweisung“ 5.000,00 €, dabei änderte sich das Guthaben um -5.010,00 €."],
    });
    const antworten = new Map([[pliantBuchungId({ nummer: 3 }), -501_000]]);
    expect((await gelesen(a, { antworten })).betraege).toEqual([1_000_000, -501_000, -700]);
  });

  it("liest ohne Guthaben je Buchung wie bei Pleo: Die belegte Lesart zählt, Unlesbares wartet", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -10_000),
      buchung(2, "TRANSACTION/REFUND", 500),
      buchung(4, "TRANSACTION/PURCHASE", 900),
      buchung(5, "TRANSACTION/NEUES", -100),
      buchung(6, "TRANSACTION/PURCHASE", -100, { waehrung: "USD" }),
    ];
    const a = attrappe("ohne", { buchungen, ohneGuthaben: true });
    expect((await gelesen(a)).betraege).toEqual([null, null, null, null, null]);
    expect(await gelesen(a, { lesarten: ["minus"] })).toMatchObject({
      betraege: [-10_000, 500, 900, -100, null],
      hinweise: ["Pliant nennt die Art „TRANSACTION/NEUES“, die OpenBuch nicht kennt.", "Pliant nennt für diese Buchung keinen Betrag in Euro (USD)."],
    });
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
    const { betraege, bewegungen, guthaben } = await gelesen(a);
    expect([new Set(betraege), bewegungen.length, new Set(bewegungen.map((b) => b.name)).size, guthaben]).toEqual([new Set([-1]), 1_100, 1_100, -2_600]);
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
    expect([karten.map((b) => b.bewegt), guthaben]).toEqual([[5_000, -5_000, 5_000, -900], 4_100]);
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
