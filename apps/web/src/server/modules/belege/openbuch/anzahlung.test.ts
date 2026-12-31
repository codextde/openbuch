import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { actor, firma, umgebung, umsatz } from "../../auswertungen/test-korrektur-ausbuchung.ts";
import { HEUTE, postenumgebung } from "../../posten/test-posten.ts";
import { hotelbeleg, salden } from "../../reisen/test-reise.ts";
import { cancelDocument } from "../index.ts";
import { anzahlungenOffen } from "./anzahlung.ts";

const konten = {
  SKR03: { bank: "1200", anzahlung: "1510", vorsteuer: "1576", verb: "1600", software: "4964" },
  SKR04: { bank: "1800", anzahlung: "1180", vorsteuer: "1406", verb: "3300", software: "6837" },
} as const;

describe.skipIf(!testDatabaseUrl)("Geleistete Anzahlungen (Postgres)", { timeout: 180_000 }, () => {
  const u = postenumgebung(umgebung());

  const vorsteuerBis = async (tag: string, konto: string) => {
    const [zeile] = await u.sql`select coalesce(sum(l.debit - l.credit), 0)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
      where l.account = ${konto} and e.date <= ${tag}`;
    return zeile!.saldo as number;
  };

  const beleg = (positions: [category: string, net: number][], angaben: Record<string, unknown>) => {
    const net = positions.reduce((s, [, n]) => s + n, 0);
    return hotelbeleg(u, {
      ...{ supplierName: "Maschinen Beispiel GmbH", amounts: [{ taxRate: 1900, net, tax: Math.round(net * 0.19) }] },
      positions: positions.map(([category, n]) => ({ category, taxRate: 1900, net: n })),
      ...angaben,
    } as Parameters<typeof hotelbeleg>[1]);
  };
  const anzahlung = (net: number, angaben = {}) =>
    beleg([["geleisteteAnzahlung", net]], { documentDate: "2026-09-01", serviceFrom: "2026-11-20", serviceTo: null, ...angaben });
  const schlussrechnung = (abzug: number, angaben = {}) =>
    beleg(
      [
        ["software", 3000_00],
        ["geleisteteAnzahlung", -abzug],
      ],
      { documentDate: "2026-11-25", serviceFrom: "2026-11-20", serviceTo: null, ...angaben },
    );

  it.each(["SKR03", "SKR04"] as const)("%s: Vorsteuer erst mit der Zahlung, die Schlussrechnung zieht ab", async (kontenrahmen) => {
    const k = konten[kontenrahmen];
    await firma(u, { kontenrahmen, versteuerung: "soll", rechtsform: "gmbh" });
    const id = await anzahlung(1000_00);
    expect(await salden(u)).toMatchObject({ [k.anzahlung]: 1000_00, [k.verb]: -1190_00 });
    // § 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG: Die Rechnung allein reicht vor der Leistung nicht
    expect(await vorsteuerBis("2026-11-19", k.vorsteuer)).toBe(0);
    const transactionId = await umsatz(u, -1190_00, "2026-09-10", "Maschinen Beispiel GmbH");
    await u.bank.allocate(actor, { transactionId, amount: -1190_00, kind: "document", documentId: id });
    expect(await vorsteuerBis("2026-09-10", k.vorsteuer)).toBe(190_00);
    expect(await salden(u)).toEqual({ [k.bank]: -1190_00, [k.anzahlung]: 1000_00, [k.vorsteuer]: 190_00 });
    expect(await anzahlungenOffen()).toMatchObject([{ lieferant: "Maschinen Beispiel GmbH", net: 1000_00, taxRate: 1900 }]);

    await expect(schlussrechnung(1000_01)).rejects.toThrow(/nur 1\.000,00.*Anzahlung offen/);
    const schluss = await schlussrechnung(1000_00);
    // Aufwand voll, Anzahlung aufgelöst, Vorsteuer nur noch vom Rest
    expect(await salden(u)).toEqual({ [k.bank]: -1190_00, [k.software]: 3000_00, [k.vorsteuer]: 570_00, [k.verb]: -2380_00 });
    expect(await anzahlungenOffen()).toEqual([]);
    await cancelDocument(actor, schluss, { reason: "Falscher Lieferant", allocationIds: [] }, HEUTE);
    expect(await anzahlungenOffen()).toMatchObject([{ net: 1000_00 }]);
  });

  const storniere = (id: string) => cancelDocument(actor, id, { reason: "Falsch", allocationIds: [] }, HEUTE);

  it("die Anzahlungsrechnung bleibt, solange eine Schlussrechnung sie abzieht", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" });
    const erste = await anzahlung(1000_00);
    const zweite = await anzahlung(500_00, { documentDate: "2026-09-15" });
    const schluss = await schlussrechnung(800_00, { invoiceNumber: "S-1" });
    // 500 € reichen nicht für den Abzug von 800 €, 1.000 € schon
    await expect(storniere(erste)).rejects.toThrow(/Die Rechnung S-1 zieht diese Anzahlung schon ab/);
    await storniere(zweite);
    await expect(storniere(erste)).rejects.toThrow(/Die Rechnung S-1/);
    await storniere(schluss);
    await storniere(erste);
    expect(await anzahlungenOffen()).toEqual([]);
  });

  it("zwei Schlussrechnungen im selben Moment ziehen dieselbe Anzahlung nur einmal ab", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" });
    const id = await anzahlung(1000_00);
    const ergebnis = await Promise.allSettled([schlussrechnung(1000_00), schlussrechnung(1000_00), schlussrechnung(1000_00)]);
    expect(ergebnis.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected", "rejected"]);
    expect(await anzahlungenOffen()).toEqual([]);
    await expect(storniere(id)).rejects.toThrow(/zieht diese Anzahlung schon ab/);
  });

  it("die Übersicht verrechnet mit derselben Regel wie der Abzug, auch wenn nur ein Beleg einen Kontakt hat", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" });
    const { createContact } = await import("../../stammdaten/index.ts");
    const angaben = { kundennummer: "", strasse: "", plz: "", ort: "", land: "DE", email: "", ustId: "", leitwegId: "", defaultFormat: null, iban: "" };
    const kontakt = await createContact(actor, { ...angaben, name: "Maschinen Beispiel GmbH", isCustomer: false, isSupplier: true });
    await anzahlung(1000_00, { supplierContactId: kontakt.id });
    await anzahlung(200_00, { supplierName: "Andere Beispiel AG" });
    await schlussrechnung(600_00, { supplierName: "maschinen beispiel gmbh " });
    expect((await anzahlungenOffen()).map((z) => [z.lieferant, z.net]).sort()).toEqual([
      ["Andere Beispiel AG", 200_00],
      ["Maschinen Beispiel GmbH", 400_00],
    ]);
  });

  it("verlangt das Leistungsdatum und eine Bilanz", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll", rechtsform: "gmbh" });
    await expect(anzahlung(500_00, { serviceFrom: null })).rejects.toThrow(/wann geleistet wird/);
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    await expect(anzahlung(500_00)).rejects.toThrow(/nur, wenn du bilanzierst/);
  });
});
