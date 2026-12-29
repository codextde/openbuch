import type { TaxTreatment } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* One-Stop-Shop vom Wechsel über Rechnung, Buchung und Voranmeldung bis zur Meldung mit Berichtigung; Regeln: packages/core/src/oss.test.ts */
describe.skipIf(!testDatabaseUrl)("One-Stop-Shop (Postgres)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let kontakte: typeof import("../stammdaten/contacts.ts");
  let bank: typeof import("../bank/index.ts");
  let oss: typeof import("./index.ts");
  let umsatzsteuer: typeof import("../umsatzsteuer/vat-figures.ts");
  const actor = "oss";
  const HEUTE = "2026-12-29";
  const Q3 = { jahr: 2026, quartal: 3 };
  const Q4 = { jahr: 2026, quartal: 4 };

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../rechnungen/index.ts");
    kontakte = await import("../stammdaten/contacts.ts");
    bank = await import("../bank/index.ts");
    oss = await import("./index.ts");
    umsatzsteuer = await import("../umsatzsteuer/vat-figures.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist") {
    await leeren(
      sql,
    )`truncate openbuch_oss_wechsel, openbuch_oss_meldungen, openbuch_oss_meldung_ruecknahmen, openbuch_oss_einnahmen, write_offs, allocations, bank_transactions,
      bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, recurring_invoices, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
    await oss.speichereOssWechsel(actor, { ab: "2026-05-04", verfahren: "zielland", grund: "schwelle" });
  }
  beforeEach(async () => {
    await firma();
  });

  const kunde = async (land = "FR", plz = "69002", ustId = "") =>
    (
      await kontakte.createContact(actor, {
        kundennummer: "",
        name: "Camille Beispiel",
        strasse: "Rue Exemple 4",
        plz,
        ort: "Lyon",
        land,
        email: "camille@example.com",
        ustId,
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  type Angaben = { netto?: number; tag?: string; land?: string; satz?: number; treatment?: TaxTreatment };
  const entwurf = async (contactId: string, { netto = 10_000, tag = "2026-08-10", land = "FR", satz = 2000, treatment = "oss_ware" }: Angaben = {}) =>
    (
      await rechnungen.createDraft(actor, {
        contactId,
        issueDate: tag,
        serviceFrom: tag,
        serviceTo: tag,
        paymentTermDays: 14,
        format: "zugferd" as const,
        note: "",
        taxTreatment: treatment,
        taxDetails: { exemption: null, ancillary: null, foreignPlace: { country: land, noForeignVat: false }, assetDisposal: false },
        lines: [{ description: "Kaffeemühle", quantity: 1000, unit: "Stk." as const, unitPrice: netto, taxRate: satz }],
      })
    ).id;
  const rechnung = async (contactId: string, angaben?: Angaben) =>
    rechnungen.finalizeInvoice(actor, await entwurf(contactId, angaben), kleinunternehmerStand, {});
  const vermerken = async (quartal: typeof Q3, abgegebenAm: string, heute = HEUTE) =>
    oss.vermerkeOssMeldung(actor, quartal, { abgegebenAm, kennung: (await oss.ossMeldung(quartal, heute))!.kennung }, heute);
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
      const inv = await rechnung(await kunde());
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
    const lyon = await kunde();
    const abgelehnt = async (id: string, grund: string) => expect(rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand, {})).rejects.toThrow(grund);
    await abgelehnt(await entwurf(lyon, { tag: "2026-05-03" }), "trag den Wechsel");
    await abgelehnt(await entwurf(lyon, { satz: 1900 }), "19 % gab es in Frankreich");
    await abgelehnt(await entwurf(lyon, { land: "AT", satz: 2000 }), "Die Ware geht nach Frankreich");
    await abgelehnt(await entwurf(await kunde("ES", "35001"), { land: "ES", satz: 2100 }), "außerhalb der EU-Umsatzsteuer");
    await abgelehnt(await entwurf(await kunde("FR", "69002", "FR40303265045")), "USt-IdNr.");
  });

  it("Meldung je Quartal: Nullmeldung, Abgabe, Storno danach als Berichtigung in der nächsten", async () => {
    const lyon = await kunde();
    const erste = await rechnung(lyon);
    await rechnung(await kunde("AT", "1010"), { land: "AT", satz: 1000, netto: 5_000, treatment: "oss_digital" });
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

    await vermerken({ jahr: 2026, quartal: 2 }, "2026-07-20");
    await vermerken(Q3, "2026-10-20");
    await expect(vermerken(Q3, "2026-10-20")).rejects.toThrow("schon eine Abgabe");
    await expect(vermerken(Q4, HEUTE)).rejects.toThrow("erst, wenn es vorbei ist");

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
    const inv = await rechnung(await kunde(), { tag: "2026-09-25" });
    const zeile = (datum: string, betrag: string, zweck: string) => [
      datum,
      datum,
      "Gebucht",
      "Beispiel",
      "Testfirma",
      zweck,
      "Eingang",
      "DE02100100100006820101",
      betrag,
      "",
      "",
      "",
    ];
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const csv = [zeile("05.10.26", "114,00", "Rechnung"), zeile("28.10.26", "-19,00", "OSS DE 123456789 Q3.2026")]
      .map((z) => z.map((c) => `"${c}"`).join(";"))
      .join("\n");
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(`${kopf}${csv}\n`), filename: "umsaetze.csv" }, null);
    const umsaetze = await sql`select id, amount::int as amount from bank_transactions order by amount desc`;
    await bank.allocate(actor, { kind: "invoice", transactionId: umsaetze[0]!.id, invoiceId: inv.id, amount: 11_400 });
    await bank.writeOff(actor, { kind: "skonto", invoiceId: inv.id, date: "2026-10-05" } as never);
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toMatchObject([{ land: "FR", netto: 9_500, steuer: 1_900 }]);
    expect((await umsatzsteuer.computeVatFigures({ year: 2026, month: 43 })).kz45).toBe(10_000);
    expect((await umsatzsteuer.computeVatFigures({ year: 2026, month: 44 })).kz45).toBe(-500);

    await vermerken({ jahr: 2026, quartal: 2 }, "2026-07-20");
    await vermerken(Q3, "2026-10-20");
    await bank.allocate(actor, { kind: "steuer", transactionId: umsaetze[1]!.id, amount: -1_900, steuer: { art: "oss", jahr: 2026, posten: "steuer" } });
    expect(await oss.ossZahlungen()).toEqual([{ jahr: 2026, erklaert: 1_900, gezahlt: 1_900 }]);
    expect(await sql`select account, debit::int as debit from journal_lines where account = '1729'`).toMatchObject([{ debit: 1_900 }]);
  });

  it("Zahlung vom Marktplatz ohne Rechnung steht mit Land und Leistungstag in der Meldung, aufgehoben nicht mehr", async () => {
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const zeile = ["02.10.26", "02.10.26", "Gebucht", "Marktplatz", "Testfirma", "Bestellung 4711", "Eingang", "DE02100100100006820101", "121,00", "", "", ""];
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(`${kopf}${zeile.map((c) => `"${c}"`).join(";")}\n`), filename: "umsaetze.csv" }, null);
    const [umsatz] = await sql`select id from bank_transactions`;
    const buche = (kategorie: object) =>
      bank.allocate(actor, {
        kind: "kategorie",
        transactionId: umsatz!.id,
        amount: 12_100,
        kategorie: { kategorie: "oss_ware", steuersatz: 2100, ...kategorie },
      } as never);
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
    expect(meldung.belege).toMatchObject([{ art: "zahlung", transactionId: umsatz!.id, nummer: "02.10.2026" }]);
    const zahlen = await umsatzsteuer.computeVatFigures({ year: 2026, month: 44 });
    expect(zahlen).toMatchObject({ kz45: 10_000, kz81: 0 });
    expect(zahlen.revenue).toMatchObject([{ treatment: "oss_ware", base: 10_000, tax: 2_100 }]);
    expect((await oss.ossAufzeichnungen(2026)).inhalt).toContain("Zahlung vom");

    const [zuordnung] = await sql`select id from allocations`;
    await bank.reverseAllocation(actor, zuordnung!.id, "2026-10-05");
    expect((await oss.ossMeldung(Q3, HEUTE))!.zeilen).toEqual([]);

    // In der Sammelaktion gilt je Umsatz der Tag der Zahlung
    const kategorie = { kategorie: "oss_ware", steuersatz: 2100, oss: { land: "NL", leistungstag: "2026-09-29" } } as const;
    const { fehler } = await bank.kategorisiereUmsaetze(actor, { transactionIds: [umsatz!.id], kategorie: kategorie as never });
    expect(fehler).toEqual([]);
    expect((await oss.ossMeldung({ jahr: 2026, quartal: 4 }, HEUTE))!.belege).toMatchObject([{ art: "zahlung", tag: "2026-10-02", netto: 10_000 }]);
  });

  it("Vorlage mit deutscher Steuer fällt nach dem Wechsel auf und lässt sich mit einem Klick umstellen", async () => {
    const vorlage = await rechnungen.createRecurring(actor, {
      name: "Musterabo Lyon",
      active: true,
      contactId: await kunde(),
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
    const inv = await rechnung(await kunde());
    await expect(oss.entferneOssWechsel(actor, "2026-05-04")).rejects.toThrow("beruhen darauf");
    await rechnungen.cancelInvoice(actor, inv.id, HEUTE);
    await oss.entferneOssWechsel(actor, "2026-05-04");
    expect((await oss.ossQuartale(HEUTE)).map((q) => q.zahlung.betrag)).toEqual([]);
  });
});
