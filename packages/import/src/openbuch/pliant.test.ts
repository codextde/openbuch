import { describe, expect, it } from "vitest";
import { PLIANT_KONTO, type PliantAttrappe, pliantAttrappe, pliantBuchungId, pliantFetch, type PliantTestbuchung } from "./pliant-attrappe.ts";
import { pliantBewegungen, pliantClient, pliantFrage, pliantKette } from "./pliant.ts";

const client = (a: PliantAttrappe, zugang = { clientId: a.clientId, clientSecret: a.clientSecret }) =>
  pliantClient({ zugang, fetch: pliantFetch(a), sleep: async () => {} });
/** Jeder Test mit eigener Client-ID: Das Token merkt sich der Prozess */
const attrappe = (clientId: string, teile: Partial<PliantAttrappe> = {}) => pliantAttrappe({ clientId, ...teile });
const buchung = (nummer: number, art: string, wirkung: number, teile: Partial<PliantTestbuchung> = {}): PliantTestbuchung => ({
  ...{ nummer, art, wirkung, tag: "2026-07-03" },
  ...teile,
});
const abrufen = async (a: PliantAttrappe, von = "2026-07-01", konto = a.konten[0]!.id) =>
  client(a).buchungen(pliantKette(await client(a).kartenkonten(), konto), von);
const gelesen = async (a: PliantAttrappe, von?: string) => {
  const { buchungen, guthaben } = await abrufen(a, von);
  const { bewegungen, unklar, summe } = pliantBewegungen(buchungen, "minus", "2026-07-31");
  return { frage: pliantFrage(buchungen), betraege: bewegungen.map((b) => b.betrag), bewegungen, unklar, summe, guthaben };
};
const glatt = (text: string) => text.replaceAll("\u00a0", " ");

describe("Richtung der Beträge bei Pliant", () => {
  it("liest die Beispiele der Anleitung ohne Rückfrage: Aufladung hoch, Kauf runter, auch ins Minus", async () => {
    const vorausbezahlt = [buchung(1, "BILL_PAYMENT/TOPUP", 100_000), buchung(2, "TRANSACTION/PURCHASE", -10_000)];
    expect(await gelesen(attrappe("anleitung-1", { buchungen: vorausbezahlt }))).toMatchObject({
      ...{ frage: null, betraege: [100_000, -10_000], unklar: [], summe: 90_000, guthaben: 90_000 },
    });
    const kredit = [buchung(1, "TRANSACTION/PURCHASE", -10_000), buchung(2, "BILL_PAYMENT/BILL", 10_000)];
    expect(await gelesen(attrappe("anleitung-2", { buchungen: kredit }))).toMatchObject({ frage: null, betraege: [-10_000, 10_000], guthaben: 0 });
  });

  it("nimmt bei Zahlungen die Richtung des Guthabens, welches Vorzeichen der Betrag auch trägt", async () => {
    const buchungen = [
      buchung(1, "BILL_PAYMENT/TOPUP", 50_000, { genannt: -50_000 }),
      buchung(2, "BILL_PAYMENT/PAYOUT", -20_000, { genannt: 20_000 }),
      buchung(3, "OTHER", -300, { genannt: 300 }),
      buchung(4, "TRANSACTION/RECHARGE", -1_500),
      buchung(5, "TRANSACTION/RECHARGE", 1_500),
      buchung(6, "BILL_PAYMENT/INTERNAL_TRANSFER", -700),
    ];
    const { frage, betraege, guthaben, summe } = await gelesen(attrappe("zahlungen", { buchungen }));
    expect([frage, betraege, guthaben === summe]).toEqual([null, [50_000, -20_000, -300, -1_500, 1_500, -700], true]);
  });

  it("bucht eine Währungsgebühr getrennt, wenn das Guthaben um sie zusätzlich sinkt, und nennt sie sonst nur", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -1_021, { gebuehr: { wert: 21, extra: true }, original: { value: -1_090, currency: "USD" } }),
      buchung(2, "TRANSACTION/PURCHASE", -1_021, { gebuehr: { wert: 21, extra: false } }),
    ];
    const { frage, bewegungen, summe, guthaben } = await gelesen(attrappe("gebuehr", { buchungen }));
    expect(bewegungen.map((b) => [b.betrag, b.gebuehr, glatt(b.text)])).toEqual([
      [-1_000, -21, "Kartenzahlung · 10,90 USD"],
      [-1_021, 0, "Kartenzahlung · Währungsgebühr 0,21 €"],
    ]);
    expect([frage, summe, guthaben]).toEqual([null, -2_042, -2_042]);
  });

  it("fragt, wenn das Guthaben gegen die Art läuft, und schlägt die umgekehrte Richtung vor", async () => {
    const buchungen = [buchung(1, "BILL_PAYMENT/TOPUP", 100_000), buchung(2, "TRANSACTION/PURCHASE", -10_000, { haendler: "Büro Lindner" })];
    const { buchungen: liste } = await abrufen(attrappe("schuld", { buchungen, alsSchuld: true }));
    const frage = pliantFrage(liste);
    expect(frage).toMatchObject({ vorschlag: "plus", gegenteil: null, ohneRichtung: 0, anlass: expect.stringContaining("offen: 2 von 2") });
    expect(frage!.zeilen.map((z) => [z.name, z.betrag])).toEqual([
      ["", 100_000],
      ["Büro Lindner", -10_000],
    ]);
    expect(pliantBewegungen(liste, "plus", "2026-07-31").bewegungen.map((b) => b.betrag)).toEqual([100_000, -10_000]);
  });

  it("fragt, wenn der Betrag nicht zum Guthaben passt oder nur die Art fehlt, und lässt Widersprüche draußen", async () => {
    const krumm = attrappe("krumm", {
      buchungen: [buchung(1, "TRANSACTION/PURCHASE", -10_000), buchung(2, "TRANSACTION/PURCHASE", -500, { genannt: 900 })],
    });
    expect(await gelesen(krumm)).toMatchObject({
      frage: { vorschlag: "minus", ohneRichtung: 1 },
      betraege: [-10_000],
      unklar: [{ sourceEventId: pliantBuchungId({ nummer: 2 }), reason: "Bei „Kartenzahlung“ passt die Richtung nicht zu Betrag und Guthaben." }],
    });
    // Ohne Guthaben belegt die Art den Betrag; nennt sie keine Richtung, muss ein Mensch antworten
    const ohneGuthaben = [buchung(1, "TRANSACTION/PURCHASE", -10_000), buchung(2, "TRANSACTION/REFUND", 500)];
    expect((await gelesen(attrappe("ohne-1", { buchungen: ohneGuthaben, ohneGuthaben: true }))).frage).toBeNull();
    const ueberweisung = [...ohneGuthaben, buchung(3, "EXTERNAL_TRANSFER", -700)];
    expect((await gelesen(attrappe("ohne-2", { buchungen: ueberweisung, ohneGuthaben: true }))).frage).toMatchObject({
      ...{ vorschlag: "minus", gegenteil: null, anlass: expect.stringContaining("offen: 1 von 3") },
    });
  });
});

describe("Pliant", () => {
  it("nennt Händler und Notiz, Unbekanntes und Fremdwährung, und übergeht Kartenprüfungen über 0", async () => {
    const buchungen = [
      buchung(1, "TRANSACTION/PURCHASE", -1_190, { haendler: "Büro Lindner", kommentar: "Papier  für\nden Drucker" }),
      buchung(2, "TRANSACTION/STATUS_INQUIRY", 0),
      buchung(3, "TRANSACTION/NEUES", -100),
      buchung(4, "TRANSACTION/PURCHASE", -100, { waehrung: "USD" }),
      buchung(5, "BILL_PAYMENT/DIRECT_DEBIT_REVERSAL", -400, { tag: "2026-08-01" }),
    ];
    const { bewegungen, unklar } = await gelesen(attrappe("arten", { buchungen }));
    expect(bewegungen).toMatchObject([
      {
        ...{ id: pliantBuchungId({ nummer: 1 }), kind: "payment", tag: "2026-07-03", name: "Büro Lindner", text: "Kartenzahlung · Papier für den Drucker" },
        referenzen: { eventCode: "TRANSACTION/PURCHASE" },
      },
    ]);
    expect(unklar.map((u) => u.reason)).toEqual([
      "Pliant nennt die Art „TRANSACTION/NEUES“, die OpenBuch nicht kennt.",
      "Pliant nennt für eine Buchung keinen Betrag in Euro (USD).",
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

  it("prüft die erste Buchung des Zeitraums gegen die davor und blättert alles durch", async () => {
    const davor = Array.from({ length: 150 }, (_, i) => buchung(i, "TRANSACTION/PURCHASE", -10, { tag: "2026-06-01" }));
    const im = Array.from({ length: 1_100 }, (_, i) => buchung(200 + i, "TRANSACTION/PURCHASE", -1, { haendler: `H${i}` }));
    const a = attrappe("viele", { buchungen: [...davor, ...im] });
    const { frage, bewegungen, guthaben, summe } = await gelesen(a);
    expect([frage, bewegungen.length, new Set(bewegungen.map((b) => b.name)).size, guthaben, summe]).toEqual([null, 1_100, 1_100, -2_600, -1_100]);
    expect(a.anfragen.filter((p) => p.endsWith("/account-entries"))).toHaveLength(4);
    expect(a.anfragen.filter((p) => p.endsWith("/transactions/details"))).toHaveLength(11);
    // Ohne Buchungen im Zeitraum gilt der Stand der letzten davor
    expect(await gelesen(a, "2026-07-20")).toMatchObject({ bewegungen: [], guthaben: -2_600 });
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
    const { buchungen, guthaben } = await abrufen(a, "2026-07-01", alt);
    expect([pliantFrage(buchungen), pliantBewegungen(buchungen, "minus", "2026-07-31").summe, guthaben]).toEqual([null, 4_100, 4_100]);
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
