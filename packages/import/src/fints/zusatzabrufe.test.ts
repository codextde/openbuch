import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fintsAuszuegeMoeglich, fintsKontoauszuege } from "./e-auszug.ts";
import { fintsKarten, fintsKartenumsaetze, kartenauszug, kartenkennung, letzteVier } from "./karte.ts";
import { fintsKontostand } from "./kontostand.ts";
import { fintsClient, fintsKonten, fintsSynchronisieren } from "./sitzung.ts";
import { type FintsTestbank, startFintsTestbank } from "./testbank.ts";

const PRODUKT = { id: "TESTPRODUKT0123456789ABCD", version: "0.9" };
const IBAN = "DE02120300000000202051";
const PDF = "%PDF-1.4\n% Kontoauszug\n%%EOF\n";

describe("FinTS: Kreditkarte, verfügbarer Betrag und Kontoauszüge", () => {
  let bank: FintsTestbank;

  beforeAll(async () => {
    bank = await startFintsTestbank({
      produktId: PRODUKT.id,
      konten: [{ iban: IBAN, nummer: "0000202051", name: "Girokonto" }],
      salden: { [IBAN]: { gebucht: "-1200,50", vorgemerkt: "-80,00", kreditlinie: "5000,00", verfuegbar: "3719,50" } },
      karten: [
        {
          nummer: "4998123456781234",
          name: "Visa Business",
          saldo: "-312,40",
          umsaetze: [
            {
              kauf: "2026-10-03",
              gebucht: "2026-10-06",
              betrag: "-92,40",
              name: "GitHub Inc",
              zweck: "Abo Oktober",
              ref: "K1",
              fremd: { betrag: "100,00", waehrung: "USD", kurs: "1,0823" },
            },
            { kauf: "2026-10-01", gebucht: "2026-10-05", betrag: "-220,00", name: "Hotel Nord", zweck: "Übernachtung", ref: "K2" },
          ],
        },
      ],
      auszuege: { [IBAN]: [{ von: "2026-09-01", bis: "2026-09-30", nummer: 9, pdf: PDF }] },
    });
  });

  afterAll(async () => {
    await bank.schliessen();
  });

  async function verbunden() {
    const client = fintsClient(PRODUKT, { url: bank.url, blz: "12030000", benutzer: "max", pin: "12345" });
    await fintsSynchronisieren(client);
    client.selectTanMethod(921);
    expect((await fintsSynchronisieren(client)).art).toBe("ok");
    return client;
  }

  it("liest Kartenumsätze mit dem Tag des Kaufs und dem Betrag in Fremdwährung", async () => {
    const client = await verbunden();
    const [karte, ...weitere] = fintsKarten(client);
    expect(weitere).toEqual([]);
    expect(kartenkennung(letzteVier(karte!)!)).toBe("KARTE1234");
    // Die Karte zählt nicht als Konto mit IBAN
    expect(fintsKonten(client).abrufbar.map((k) => k.iban)).toEqual([IBAN]);

    const antwort = await fintsKartenumsaetze(client, karte!, "2026-10-04", "2026-10-31");
    if (antwort.art !== "ok") throw new Error(antwort.art);
    expect(antwort.wert.saldo).toEqual({ betrag: -31_240, tag: "2026-10-31" });
    const auszug = kartenauszug({ name: "Visa", umsaetze: antwort.wert.umsaetze, dateFrom: "2026-10-04", dateTo: "2026-10-31" });
    expect(auszug).toMatchObject({ periodFrom: "2026-10-01", periodTo: "2026-10-31", warnings: [] });
    expect(auszug.transactions).toEqual([
      expect.objectContaining({
        bookingDate: "2026-10-01",
        valueDate: "2026-10-05",
        amount: -22_000,
        counterpartyName: "Hotel Nord",
        purpose: "Übernachtung",
        index: 0,
      }),
      expect.objectContaining({
        bookingDate: "2026-10-03",
        amount: -9_240,
        purpose: "Abo Oktober · USD 100,00 zum Kurs 1,0823",
        bankReference: "K1",
        index: 1,
      }),
    ]);
  });

  it("nennt gebuchten, vorgemerkten und verfügbaren Betrag samt Kreditlinie", async () => {
    const client = await verbunden();
    expect(await fintsKontostand(client, fintsKonten(client).abrufbar[0]!)).toMatchObject({
      gebucht: -120_050,
      vorgemerkt: -8_000,
      kreditlinie: 500_000,
      verfuegbar: 371_950,
    });
  });

  it("holt Kontoauszüge als PDF mit Zeitraum und Nummer", async () => {
    const client = await verbunden();
    const konto = fintsKonten(client).abrufbar[0]!;
    expect(fintsAuszuegeMoeglich(client, konto)).toBe(true);
    const antwort = await fintsKontoauszuege(client, konto);
    if (antwort.art !== "ok") throw new Error(antwort.art);
    expect(antwort.wert.map((a) => ({ ...a, bytes: Buffer.from(a.bytes).toString("latin1") }))).toEqual([
      { bytes: PDF, von: "2026-09-01", bis: "2026-09-30", nummer: "9/2026" },
    ]);
  });

  it("lässt alles weg, was die Bank nicht anbietet", async () => {
    const ohne = await startFintsTestbank({ produktId: PRODUKT.id, konten: [{ iban: IBAN, nummer: "0000202051", name: "Girokonto" }] });
    try {
      const client = fintsClient(PRODUKT, { url: ohne.url, blz: "12030000", benutzer: "max", pin: "12345" });
      await fintsSynchronisieren(client);
      client.selectTanMethod(921);
      await fintsSynchronisieren(client);
      const konto = fintsKonten(client).abrufbar[0]!;
      const anfragen = ohne.zustand.anfragen.length;
      expect(fintsKarten(client)).toEqual([]);
      expect(fintsAuszuegeMoeglich(client, konto)).toBe(false);
      expect(await fintsKontostand(client, konto)).toBeNull();
      expect(ohne.zustand.anfragen).toHaveLength(anfragen);
    } finally {
      await ohne.schliessen();
    }
  });
});
