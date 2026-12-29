import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Zusammenfassende Meldung je Monat bei mehr als 50.000 € Lieferungen im Quartal (§ 18a Abs. 1 UStG, UStAE 18a.2) */
describe.skipIf(!testDatabaseUrl)("Zusammenfassende Meldung je Monat (Postgres)", () => {
  let zm: typeof import("./zm.ts");
  let rhythmus: typeof import("./zm-monatlich.ts");
  let vermerk: typeof import("./zm-vermerk.ts");
  let pruefen: typeof import("./zm-pruefen.ts");
  let invoices: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const q2 = { year: 2026, month: 42 };
  const april = { year: 2026, month: 4 };
  const mai = { year: 2026, month: 5 };
  const juni = { year: 2026, month: 6 };

  beforeAll(async () => {
    process.env.HABEN_EVATR = "off";
    sql = await setupTestDb();
    zm = await import("./zm.ts");
    rhythmus = await import("./zm-monatlich.ts");
    vermerk = await import("./zm-vermerk.ts");
    pruefen = await import("./zm-pruefen.ts");
    invoices = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    fristen = await import("../finanzamt/fristen.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    delete process.env.HABEN_EVATR;
    await sql?.end();
  });

  let kunde = "";
  beforeEach(async () => {
    if (!sql) return;
    await leeren(sql)`truncate openbuch_zm_wechsel, zm_filings, zm_submissions, vat_return_submissions, vat_returns, elster_certificates, write_offs,
      allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters,
      contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE136695976', 'BY', 'DE89370400440532013000', 'soll', 'SKR03')`;
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(Buffer.from("pfx"))})`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Alpenblick GmbH",
      strasse: "Ring 1",
      plz: "1010",
      ort: "Wien",
      land: "AT",
      email: "a@b.example",
      ustId: "ATU12345678",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    kunde = contact.id;
  });

  async function rechnung(issueDate: string, net: number, taxTreatment: "reverse_charge" | "ig_lieferung" = "ig_lieferung") {
    const draft = await invoices.createDraft(actor, {
      contactId: kunde,
      issueDate,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      taxTreatment,
      exemptionReason: "",
      lines: [{ description: "Ware", quantity: 1000, unit: "Psch." as const, unitPrice: net, taxRate: 0 }],
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  let lastXml = "";
  const liveClient = (): ElsterClient => {
    const fake = new EricGeprueftClient();
    return {
      validate: (xml) => fake.validate(xml),
      send: (xml, ...rest) => {
        lastXml = xml;
        return fake.send(xml, ...rest);
      },
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
    };
  };
  const senden = (period: { year: number; month: number }) => zm.submitZm(actor, liveClient(), { kind: "send", period, pin: "1234", herstellerId: "12345" });
  const zeilen = async (period: { year: number; month: number }) => (await zm.zmOverview(period)).zeilen.map((z) => [z.art, z.betrag]);
  const vorschlag = async (period: { year: number; month: number }) => (await zm.zmOverview(period)).issues.filter((i) => i.wechsel);
  const zmFristen = async (heute: string) => (await fristen.listFristen(heute)).filter((f) => f.art === "zm");

  it("Grenze im zweiten Monat: ab da je Monat, Leistungen im letzten Monat des Quartals, beide Fristen am 25.06.", async () => {
    await rechnung("2026-04-15", 3_000_000);
    await rechnung("2026-05-12", 3_000_000);
    await rechnung("2026-04-20", 100_000, "reverse_charge");
    await rechnung("2026-06-10", 1_000_000);
    expect(await vorschlag(q2)).toMatchObject([{ tone: "error", wechsel: { year: 2026, month: 5, monatlich: true } }]);
    await expect(senden(q2)).rejects.toThrow("monatlich abzugeben");

    await rhythmus.speichereZmWechsel(actor, { year: 2026, month: 5, monatlich: true });
    expect((await zm.zmOverview(q2)).issues).toContainEqual(expect.objectContaining({ tone: "error", zeitraum: april }));
    expect(await zeilen(april)).toEqual([["L", 3_000_000]]);
    expect(await zeilen(mai)).toEqual([["L", 3_000_000]]);
    expect(await zeilen(juni)).toEqual([
      ["L", 1_000_000],
      ["S", 100_000],
    ]);
    expect(await zm.zmZeitraeume()).toEqual([april, mai, juni].map((p) => ({ ...p, sent: false })));
    const offen = await zmFristen("2026-05-20");
    expect(new Map(offen.map((f) => [f.id, f.datum]))).toEqual(
      new Map([
        ["zm-2026-04", "2026-06-25"],
        ["zm-2026-05", "2026-06-25"],
        ["zm-2026-06", "2026-07-27"],
      ]),
    );

    await senden(april);
    // ZM: Meldezeiträume 21 bis 32 stehen für Januar bis Dezember
    expect(lastXml).toMatch(/>24</);
    await senden(mai);
    await senden(juni);
    expect((await zm.zmOverview(juni)).sent).toBe(true);
    expect(await pruefen.zmAbweichungenImQuartal(q2)).toEqual([]);
    expect((await zmFristen("2026-06-20")).filter((f) => f.status === "offen")).toEqual([]);
    await expect(rhythmus.speichereZmWechsel(actor, { year: 2026, month: 4, monatlich: false })).rejects.toThrow("April 2026, Mai 2026, Juni 2026");
  }, 90_000);

  it("Grenze erst im dritten Monat: das Quartal bleibt eine Meldung, danach vier Quartale lang monatlich", async () => {
    await rechnung("2026-04-15", 3_000_000);
    await rechnung("2026-06-10", 3_000_000);
    await rechnung("2026-07-10", 100_000);
    expect(await vorschlag(q2)).toMatchObject([{ tone: "info", wechsel: { year: 2026, month: 7, monatlich: true } }]);
    const q3 = { year: 2026, month: 43 };
    expect(await vorschlag(q3)).toMatchObject([{ tone: "error", wechsel: { year: 2026, month: 7, monatlich: true } }]);

    await senden(q2);
    // Der Beginn im gemeldeten Quartal passt nicht mehr
    await expect(rhythmus.speichereZmWechsel(actor, { year: 2026, month: 5, monatlich: true })).rejects.toThrow("2. Quartal 2026");
    await rhythmus.speichereZmWechsel(actor, { year: 2026, month: 7, monatlich: true });
    expect(await zeilen({ year: 2026, month: 7 })).toEqual([["L", 100_000]]);
    expect((await zm.zmOverview(q2)).issues.filter((i) => i.zeitraum)).toEqual([]);

    // Zurück zum Quartal erst, wenn vier Quartale unter der Grenze davor liegen
    await expect(rhythmus.speichereZmWechsel(actor, { year: 2027, month: 4, monatlich: false })).rejects.toThrow("2. Quartal 2026");
    await expect(rhythmus.speichereZmWechsel(actor, { year: 2027, month: 8, monatlich: false })).rejects.toThrow("Beginn");
    await rechnung("2027-07-12", 100_000);
    expect(await vorschlag({ year: 2027, month: 7 })).toMatchObject([{ tone: "info", wechsel: { year: 2027, month: 7, monatlich: false } }]);
    await rhythmus.speichereZmWechsel(actor, { year: 2027, month: 7, monatlich: false });
    expect(await rhythmus.ladeZmWechsel()).toEqual([
      { year: 2026, month: 7, monatlich: true },
      { year: 2027, month: 7, monatlich: false },
    ]);
    expect(await zeilen({ year: 2027, month: 43 })).toEqual([["L", 100_000]]);
  }, 90_000);

  it("nur Leistungen: kein Hinweis zum Rhythmus, auch bei hohen Beträgen je Quartal", async () => {
    await rechnung("2026-04-15", 9_000_000, "reverse_charge");
    expect(await vorschlag(q2)).toEqual([]);
    await senden(q2);
  }, 60_000);

  it("bei jährlicher Meldung geht der Wechsel nicht; eine Monatsmeldung von außerhalb lässt sich vermerken", async () => {
    await rechnung("2026-05-12", 6_000_000);
    await rhythmus.speichereZmWechsel(actor, { year: 2026, month: 5, monatlich: true });
    const file = { bytes: new TextEncoder().encode("%PDF-1.4\n% Protokoll\n%%EOF\n"), filename: "zm.pdf" };
    const bestaetigt = (await zm.zmOverview(mai)).zeilen;
    await vermerk.vermerkeZmAbgabe(actor, mai, { filedOn: "2026-06-20", kennung: "BZSt-1", zeilen: bestaetigt, file }, "2026-06-20");
    expect((await zmFristen("2026-06-21")).find((f) => f.id === "zm-2026-05")?.status).toBe("erledigt");
    await expect(vermerk.vermerkeZmAbgabe(actor, juni, { filedOn: "2026-07-20", kennung: "BZSt-2", zeilen: [], file }, "2026-07-20")).rejects.toThrow(
      "Im Monat",
    );

    await sql`insert into vat_frequencies (year, frequency, zm_jaehrlich) values (2027, 'keine', true) on conflict do nothing`;
    await expect(rhythmus.speichereZmWechsel(actor, { year: 2027, month: 1, monatlich: true })).rejects.toThrow("jährliche");
    await sql`delete from vat_frequencies where year = 2027`;
  }, 60_000);
});
