import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { HEUTE, ossAufbau } from "../../testdaten/oss-aufbau.ts";

/* One-Stop-Shop vom Wechsel über Rechnung, Buchung und Voranmeldung bis zur Meldung mit Berichtigung; Regeln: packages/core/src/oss.test.ts */
describe.skipIf(!testDatabaseUrl)("One-Stop-Shop (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let bank: typeof import("../bank/index.ts");
  let oss: typeof import("./index.ts");
  let umsatzsteuer: typeof import("../umsatzsteuer/vat-figures.ts");
  let aufbau: Awaited<ReturnType<typeof ossAufbau>>;
  const actor = "oss";
  const Q3 = { jahr: 2026, quartal: 3 };
  const Q4 = { jahr: 2026, quartal: 4 };

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../rechnungen/index.ts");
    bank = await import("../bank/index.ts");
    oss = await import("./index.ts");
    umsatzsteuer = await import("../umsatzsteuer/vat-figures.ts");
    aufbau = await ossAufbau(sql);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(...art: Parameters<typeof aufbau.firma>) {
    await aufbau.firma(...art);
    await oss.speichereOssWechsel(actor, { ab: "2026-05-04", verfahren: "zielland", grund: "schwelle" });
    await oss.speichereOssAnmeldung(actor, { von: "2026-05-04", bis: null });
  }
  beforeEach(async () => {
    await firma();
  });

  const konten = (invoiceId: string) =>
    sql`select l.account, (l.debit - l.credit)::int as betrag, l.tax_code from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_id = ${invoiceId} order by l.debit desc, l.credit desc`.then((zeilen) => zeilen.map((z) => [z.account, z.betrag, z.tax_code]));

  it.each([
    ["SKR03", "ist", "1400", "8320", "1767"],
    ["SKR04", "soll", "1200", "4320", "3817"],
  ] as const)(
    "%s, %s: Rechnung nach Frankreich mit 20 Prozent bucht auf eigene Konten, Kz 45 trägt nur das Netto",
    async (kr, versteuerung, forderung, erloes, steuer) => {
      await firma(kr, versteuerung);
      const inv = await aufbau.rechnung(await aufbau.kunde());
      expect(inv).toMatchObject({ net: 10_000, tax: 2_000, gross: 12_000, status: "final" });
      expect(await konten(inv.id)).toEqual([
        [forderung, 12_000, null],
        [erloes, -10_000, "OSS"],
        [steuer, -2_000, "OSS"],
      ]);
      const zahlen = await umsatzsteuer.computeVatFigures({ year: 2026, month: 43 });
      expect(zahlen).toMatchObject({ kz45: 10_000, kz81: 0, kz86: 0 });
      expect(await sql`select * from haben_integrity_problems(10) where zeile = ${inv.id}`).toEqual([]);
    },
  );

  it("Lehnt ab, was nicht in den One-Stop-Shop gehört", async () => {
    const lyon = await aufbau.kunde();
    const abgelehnt = async (id: string, grund: string) => expect(rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand, {})).rejects.toThrow(grund);
    await abgelehnt(await aufbau.entwurf(lyon, { tag: "2026-05-03" }), "trag den Wechsel");
    await abgelehnt(await aufbau.entwurf(lyon, { satz: 1900 }), "19 % gab es in Frankreich");
    await abgelehnt(await aufbau.entwurf(lyon, { land: "AT", satz: 2000 }), "Die Ware geht nach Frankreich");
    await abgelehnt(await aufbau.entwurf(await aufbau.kunde("ES", "35001"), { land: "ES", satz: 2100 }), "außerhalb der EU-Umsatzsteuer");
    await abgelehnt(await aufbau.entwurf(await aufbau.kunde("FR", "69002", "FR40303265045")), "USt-IdNr.");
  });

  it("Meldung je Quartal: Nullmeldung, Abgabe, Storno danach als Berichtigung in der nächsten", async () => {
    const lyon = await aufbau.kunde();
    const erste = await aufbau.rechnung(lyon);
    await aufbau.rechnung(await aufbau.kunde("AT", "1010"), { land: "AT", satz: 1000, netto: 5_000, treatment: "oss_digital" });
    expect((await oss.ossQuartale(HEUTE)).map((q) => [q.quartal, q.zahlung.betrag])).toEqual([
      [4, 0],
      [3, 2_500],
      [2, 0],
    ]);
    const q3 = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(q3.zeilen).toEqual([
      { satzart: 2, land: "AT", satz: 1000, typ: "REDUCED", netto: 5_000, steuer: 500 },
      { satzart: 3, land: "FR", satz: 2000, typ: "STANDARD", netto: 10_000, steuer: 2_000 },
    ]);
    expect(q3.hinweise.map((h) => h.text).join(" ")).toContain("2. Quartal 2026");

    await aufbau.vermerken({ jahr: 2026, quartal: 2 }, "2026-07-20");
    await aufbau.vermerken(Q3, "2026-10-20");
    await expect(aufbau.vermerken(Q3, "2026-10-20")).rejects.toThrow("schon eine Abgabe");
    await expect(aufbau.vermerken(Q4, HEUTE)).rejects.toThrow("erst, wenn es vorbei ist");

    await rechnungen.cancelInvoice(actor, erste.id, HEUTE);
    const danach = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(danach.zeilen).toEqual(q3.zeilen);
    const q4 = (await oss.ossMeldung(Q4, HEUTE))!;
    expect(q4).toMatchObject({
      zeilen: [],
      berichtigungen: [{ ...Q3, land: "FR", bisher: 2_000, berichtigt: 0 }],
      zahlung: { betrag: 0, erstattungen: [{ land: "FR", betrag: 2_000 }] },
    });

    const datei = await oss.ossDatei(Q4, "datei", HEUTE);
    expect(datei).toMatchObject({ inhalt: "#v2.0\n1,FR\n6,FR,2026,3,20.00,0.00\n" });
    const pdf = await oss.ossDatei(Q3, "pdf", HEUTE);
    expect(new TextDecoder("latin1").decode((pdf!.inhalt as Uint8Array).slice(0, 5))).toBe("%PDF-");
    const aufzeichnungen = (await oss.ossAufzeichnungen(2026)).inhalt;
    expect(aufzeichnungen).toContain("Kaffeemühle");
    expect(aufzeichnungen.split("\r\n")).toHaveLength(5);

    // Ein zurückgenommener Vermerk: Das Quartal ist wieder offen und rechnet das Storno ein
    await oss.nimmOssMeldungZurueck(actor, Q3);
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen.map((z) => z.land)).toEqual(["AT"]);
    await expect(oss.nimmOssMeldungZurueck(actor, { jahr: 2026, quartal: 2 })).resolves.toBeUndefined();
  });

  it("Skonto mindert die Steuer des Quartals der Leistung, die Zahlung an das BZSt steht je Jahr daneben", async () => {
    const inv = await aufbau.rechnung(await aufbau.kunde(), { tag: "2026-09-25" });
    const [eingang, abgang] = await aufbau.umsaetze(
      { datum: "05.10.26", betrag: "114,00", zweck: "Rechnung" },
      { datum: "28.10.26", betrag: "-19,00", zweck: "OSS DE 123456789 Q3.2026" },
    );
    await bank.allocate(actor, { kind: "invoice", transactionId: eingang!, invoiceId: inv.id, amount: 11_400 });
    await bank.writeOff(actor, { kind: "skonto", invoiceId: inv.id, date: "2026-10-05" } as never);
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toMatchObject([{ land: "FR", netto: 9_500, steuer: 1_900 }]);
    expect((await umsatzsteuer.computeVatFigures({ year: 2026, month: 43 })).kz45).toBe(10_000);
    expect((await umsatzsteuer.computeVatFigures({ year: 2026, month: 44 })).kz45).toBe(-500);

    await aufbau.vermerken({ jahr: 2026, quartal: 2 }, "2026-07-20");
    await aufbau.vermerken(Q3, "2026-10-20");
    await bank.allocate(actor, { kind: "steuer", transactionId: abgang!, amount: -1_900, steuer: { art: "oss", jahr: 2026, posten: "steuer" } });
    expect(await oss.ossZahlungen()).toEqual([{ jahr: 2026, erklaert: 1_900, gezahlt: 1_900 }]);
    expect(await sql`select account, debit::int as debit from journal_lines where account = '1729'`).toMatchObject([{ debit: 1_900 }]);
  });

  it("Zahlung vom Marktplatz ohne Rechnung steht mit Land und Leistungstag in der Meldung, aufgehoben nicht mehr", async () => {
    const [umsatz] = await aufbau.umsaetze({ datum: "02.10.26", betrag: "121,00", zweck: "Bestellung 4711" });
    const buche = (kategorie: object) => aufbau.buche(umsatz!, 12_100, kategorie);
    await expect(buche({})).rejects.toThrow("Wähle das Land");
    await expect(buche({ oss: { land: "NL", leistungstag: "2026-05-03" } })).rejects.toThrow("trag den Wechsel");
    await expect(buche({ steuersatz: 2000, oss: { land: "NL", leistungstag: "2026-09-29" } })).rejects.toThrow("20 % gab es in Niederlande");
    await expect(buche({ oss: { land: "NL", leistungstag: "2062-09-29" } })).rejects.toThrow("zu weit nach der Zahlung");
    await buche({ oss: { land: "NL", leistungstag: "2026-09-29" } });
    expect(await sql`select account, credit::int as credit, tax_code from journal_lines where credit > 0 order by credit desc`).toMatchObject([
      { account: "8320", credit: 10_000, tax_code: "OSS" },
      { account: "1767", credit: 2_100, tax_code: "OSS" },
    ]);
    const meldung = (await oss.ossMeldung(Q3, HEUTE))!;
    expect(meldung.zeilen).toMatchObject([{ land: "NL", satz: 2_100, netto: 10_000, steuer: 2_100 }]);
    expect(meldung.belege).toMatchObject([{ art: "zahlung", transactionId: umsatz!, nummer: "02.10.2026" }]);
    // Kz 45 im Quartal der Leistung wie die Meldung, nicht in dem der Zahlung
    const zahlen = await umsatzsteuer.computeVatFigures({ year: 2026, month: 43 });
    expect(zahlen).toMatchObject({ kz45: 10_000, kz81: 0 });
    expect(await umsatzsteuer.computeVatFigures({ year: 2026, month: 44 })).toMatchObject({ kz45: 0, revenue: [] });
    expect(zahlen.revenue).toMatchObject([{ treatment: "oss_ware", base: 10_000, tax: 2_100 }]);
    expect((await oss.ossAufzeichnungen(2026)).inhalt).toContain("Zahlung vom");

    const [zuordnung] = await sql`select id from allocations`;
    await bank.reverseAllocation(actor, zuordnung!.id, "2026-10-05");
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toEqual([]);

    // In der Sammelaktion gilt je Umsatz der Tag der Zahlung
    const kategorie = { kategorie: "oss_ware", steuersatz: 2100, oss: { land: "NL", leistungstag: "2026-09-29" } } as const;
    const { fehler } = await bank.kategorisiereUmsaetze(actor, { transactionIds: [umsatz!], kategorie: kategorie as never });
    expect(fehler).toEqual([]);
    expect((await oss.ossMeldung({ jahr: 2026, quartal: 4 }, HEUTE))!.belege).toMatchObject([{ art: "zahlung", tag: "2026-10-02", netto: 10_000 }]);
  });

  // § 16 Abs. 6 Satz 4 UStG: Kurs der EZB vom letzten Tag des Quartals, im Konto steht der Monatskurs des BMF
  it("lehnt Verkäufe aus Abrechnungen in schwedischen Kronen und Złoty ab, statt sie zum falschen Kurs zu melden", async () => {
    const [umsatz] = await aufbau.umsaetze({ datum: "02.10.26", betrag: "125,00", zweck: "Bestellung 4712" });
    const kategorie = { steuersatz: 2500, oss: { land: "SE", leistungstag: "2026-09-29" } };
    await sql`update bank_accounts set marketplace = 'Amazon.se'`;
    await expect(aufbau.buche(umsatz!, 12_500, kategorie)).rejects.toThrow("Kurs der EZB vom letzten Tag des Quartals");
    expect(await sql`select count(*)::int as n from allocations`).toEqual([{ n: 0 }]);
    await sql`update bank_accounts set marketplace = 'Amazon.de'`;
    await aufbau.buche(umsatz!, 12_500, kategorie);
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toMatchObject([{ land: "SE", netto: 10_000, steuer: 2_500 }]);
  });

  it("Vorlage mit deutscher Steuer fällt nach dem Wechsel auf und lässt sich mit einem Klick umstellen", async () => {
    const vorlage = await rechnungen.createRecurring(actor, {
      name: "Musterabo Lyon",
      active: true,
      contactId: await aufbau.kunde(),
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      taxDetails: {
        exemption: null,
        ancillary: null,
        foreignPlace: null,
        assetDisposal: false,
        euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" },
      },
      exemptionReason: "",
      lines: [{ description: "Zugang", quantity: 1000, unit: "Psch.", unitPrice: 1_000, taxRate: 1900 }],
      recurrence: "P1M",
      nextDate: "2026-09-01",
      endDate: null,
      servicePeriod: "laufend",
      mode: "entwurf",
    } as never);
    expect(await rechnungen.ossUnpassend("2026-08-20")).toMatchObject([
      {
        art: "vorlage",
        id: vorlage.id,
        problem: expect.stringContaining("gilt hier die Steuer des Ziellands"),
        uebernahme: ["oss_ware", "oss_digital"],
        land: "FR",
      },
    ]);
    await rechnungen.uebernehmeOss(actor, vorlage.id, "oss_digital");
    expect(
      await sql`select tax_treatment, tax_details->'foreignPlace'->>'country' as land, lines->0->'taxRate' as satz, lines->0->'unitPrice' as preis from recurring_invoices`,
    ).toMatchObject([{ tax_treatment: "oss_digital", land: "FR", satz: 2000, preis: 1000 }]);
    expect(await rechnungen.ossUnpassend("2026-08-20")).toEqual([]);
  });

  it("Der Wechsel lässt sich nicht zurücknehmen, solange Rechnungen darauf beruhen", async () => {
    const inv = await aufbau.rechnung(await aufbau.kunde());
    await expect(oss.entferneOssWechsel(actor, "2026-05-04")).rejects.toThrow("beruhen darauf");
    await rechnungen.cancelInvoice(actor, inv.id, HEUTE);
    await oss.entferneOssWechsel(actor, "2026-05-04");
    // Angemeldet bleibt die Firma: Fällig sind Nullmeldungen, bis auch die Anmeldung weg ist
    expect((await oss.ossQuartale(HEUTE)).map((q) => q.zahlung.betrag)).toEqual([0, 0, 0]);
    const [anmeldung] = await sql`select id from openbuch_oss_registrierungen`;
    await oss.entferneOssAnmeldung(actor, anmeldung!.id);
    expect(await oss.ossQuartale(HEUTE)).toEqual([]);
  });
});
