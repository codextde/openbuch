import type { InvoiceDocument } from "@haben/dokumente";
import { pruefeAmtlich } from "@haben/dokumente/amtliche-regeln";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoiceStatusDetail } from "../../../../components/InvoiceStatus.tsx";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

const gesetzt = vi.hoisted(() => ({ rechnungen: [] as InvoiceDocument[] }));
vi.mock("@haben/dokumente", async (importOriginal) => {
  const original = await importOriginal<typeof import("@haben/dokumente")>();
  return {
    ...original,
    buildEInvoice: (...args: Parameters<typeof original.buildEInvoice>) => {
      gesetzt.rechnungen.push(args[0]);
      return original.buildEInvoice(...args);
    },
  };
});

/**
 * Sicherheitseinbehalt: Die Rechnung bleibt voll gebucht und versteuert (Abschn. 17.1 Abs. 5 UStAE), nur ein Teil wird Jahre
 * später fällig. Rechnungsliste, Mahnung, offene Posten und Fristen lesen ihn als zweite Rate.
 */
describe.skipIf(!testDatabaseUrl)("Sicherheitseinbehalt (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let auswertungen: typeof import("../../auswertungen/index.ts");
  let finanzamt: typeof import("../../finanzamt/index.ts");
  let vat: typeof import("../../umsatzsteuer/index.ts");
  let kunde: string;
  const actor = "einbehalt";
  const ENDE = "2031-08-31";

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    auswertungen = await import("../../auswertungen/index.ts");
    finanzamt = await import("../../finanzamt/index.ts");
    vat = await import("../../umsatzsteuer/index.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    gesetzt.rechnungen.length = 0;
    await leeren(sql)`truncate dunnings, audit_log, invoices, invoice_number_counters, contacts, journal_entries, bank_accounts, cash_entries, company cascade`;
    await sql`insert into company (id,name,rechtsform,strasse,plz,ort,email,telefon,steuernummer,bundesland,iban,ust_id,kontenrahmen,versteuerung,dunning)
      values (1,'Trockenbau GmbH','gmbh','Musterstraße 1','93047','Regensburg','rechnung@example.com','0941 1','198/113/10010','BY',
      'DE89370400440532013000','DE123456788','SKR03','soll','{"baseRate": 127, "fees": {"1": 0, "2": 500, "3": 1000}, "deadlineDays": 10}'::jsonb)`;
    const contacts = await import("../../stammdaten/index.ts");
    const adresse = { strasse: "Baustraße 1", plz: "20095", ort: "Hamburg", land: "DE", email: "rechnung@example.org" };
    const ohne = { kundennummer: "", iban: "", leitwegId: "", defaultFormat: null };
    kunde = (await contacts.createContact(actor, { ...ohne, ...adresse, name: "Hochbau Nord GmbH", ustId: "DE136695976" })).id;
  }, 30_000);

  type Felder = Partial<Parameters<typeof rechnungen.createDraft>[1]>;
  const entwurf = (einbehalt: Record<string, unknown>, felder: Felder = {}) =>
    rechnungen.createDraft(actor, {
      contactId: kunde,
      issueDate: "2026-09-01",
      serviceFrom: "2026-08-31",
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Trockenbauarbeiten", quantity: 1000, unit: "Psch.", unitPrice: 10_000_00, taxRate: 1900 }],
      extras: { retentionDue: ENDE, ...einbehalt },
      ...felder,
    });
  const fest = async (einbehalt: Record<string, unknown>, felder: Felder = {}) =>
    rechnungen.finalizeInvoice(actor, (await entwurf(einbehalt, felder)).id, kleinunternehmerStand);
  const FUENF_PROZENT = { retentionPercent: 500 };
  const zahlen = (invoiceId: string, date: string, amount: number) => bank.createCashInvoiceEntry(actor, { invoiceId, date, amount }, date);
  const inDerListe = async (today: string, id: string) => (await rechnungen.listInvoices(today, id))[0]!;
  const einbehaltFrist = async (today: string) => (await finanzamt.listFristen(today)).filter((f) => f.art === "einbehalt");

  it("5 % der Rechnung samt Umsatzsteuer: nur der Rest ist jetzt fällig, die Umsatzsteuer steht voll in der Voranmeldung", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    expect(rechnung.gross).toBe(11_900_00);
    expect((await vat.computeVatFigures({ year: 2026, month: 8 })).kz81).toBe(10_000_00);
    expect(await inDerListe("2026-09-10", rechnung.id)).toMatchObject({ listStatus: "offen", dueDate: rechnung.dueDate, open: 11_900_00 });

    await zahlen(rechnung.id, "2026-09-15", 11_305_00);
    const danach = await inDerListe("2026-12-01", rechnung.id);
    expect(danach).toMatchObject({ listStatus: "teilbezahlt", dueDate: ENDE, open: 595_00 });
    expect(danach.raten).toMatchObject({ einbehalt: true, stand: [{ open: 0 }, { amount: 595_00, open: 595_00, dueDate: ENDE }] });
    expect(await rechnungen.overdueInvoices("2026-12-01")).toEqual([]);

    // Nach dem Tag überfällig, mit der Zahlung erledigt
    expect((await inDerListe("2031-09-02", rechnung.id)).listStatus).toBe("ueberfaellig");
    await zahlen(rechnung.id, "2031-09-01", 595_00);
    expect((await inDerListe("2031-09-02", rechnung.id)).listStatus).toBe("bezahlt");
    expect(await sql`select * from haben_integrity_problems(100)`).toEqual([]);
  });

  it("steht mit Betrag und Tag auf der Rechnung, der QR-Code trägt nur den fälligen Teil, die E-Rechnung hält die amtlichen Regeln ein", async () => {
    const rechnung = await fest(FUENF_PROZENT, { format: "xrechnung-cii" });
    expect(gesetzt.rechnungen.at(-1)!.retention).toEqual({ percent: 500, amount: 595_00, dueDate: ENDE });
    const xml = rechnung.xml!.replaceAll("\u00a0", " ");
    expect(xml).toContain("Davon sind bis zum 15.09.2026 11.305,00 € zu zahlen; der Sicherheitseinbehalt von 595,00 € ist am 31.08.2031 fällig.");
    // Die Summen der E-Rechnung bleiben die der ganzen Rechnung (BT-115 = BT-112 − BT-113)
    expect(xml).toContain("11900.00");
    expect((await pruefeAmtlich(rechnung.xml!))?.filter((b) => b.stufe === "fehler")).toEqual([]);
  });

  it("die E-Mail nennt den Betrag, der jetzt zu zahlen ist", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    const { templates } = await rechnungen.invoiceMailDraft(rechnung.id);
    expect(JSON.stringify(templates).replaceAll("\u00a0", " ")).toContain("11.900,00 €, davon 11.305,00 € zahlbar bis zum 15.09.2026");
  });

  it("bleibt nach den Abschlägen nur der Einbehalt offen, fordert die Rechnung vor seinem Tag nichts", async () => {
    const abschlag = await fest(
      { retentionPercent: null, retentionDue: null },
      { variant: "abschlag", serviceFrom: null, issueDate: "2026-07-01", advanceType: "anzahlung" },
    );
    const schluss = await fest(
      { retentionAmount: 595_00 },
      {
        variant: "schluss",
        format: "xrechnung-cii",
        deducts: [abschlag.id],
        lines: [{ description: "Trockenbauarbeiten", quantity: 1000, unit: "Psch.", unitPrice: 10_500_00, taxRate: 1900 }],
      },
    );
    expect(schluss.gross).toBe(595_00);
    const xml = schluss.xml!.replaceAll("\u00a0", " ");
    expect(xml).toContain("Offen bleibt nur der Sicherheitseinbehalt von 595,00 €; er ist am 31.08.2031 fällig.");
    expect(xml).not.toContain("0,00 € zu zahlen");
    expect(xml).toMatch(/<ram:DueDateDateTime>\s*<udt:DateTimeString format="102">20310831</);
    expect((await pruefeAmtlich(schluss.xml!))?.filter((b) => b.stufe === "fehler")).toEqual([]);
    const { templates } = await rechnungen.invoiceMailDraft(schluss.id);
    expect(JSON.stringify(templates).replaceAll("\u00a0", " ")).toContain("595,00 €, als Sicherheitseinbehalt fällig am 31.08.2031");
    expect(await inDerListe("2026-12-01", schluss.id)).toMatchObject({ listStatus: "offen", dueDate: ENDE });
    expect((await auswertungen.openPositions("2026-12-01")).receivables.filter((p) => p.id === schluss.id)).toMatchObject([{ open: 595_00, dueDate: ENDE }]);
  });

  it("offene Posten zeigen beide Teile mit ihrem Tag", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    const posten = (await auswertungen.openPositions("2026-09-20")).receivables.filter((p) => p.id === rechnung.id);
    expect(posten.map(({ open, dueDate, rate }) => ({ open, dueDate, rate }))).toEqual([
      { open: 11_305_00, dueDate: rechnung.dueDate, rate: { nr: 1, von: 2, einbehalt: true } },
      { open: 595_00, dueDate: ENDE, rate: { nr: 2, von: 2, einbehalt: true } },
    ]);
  });

  it("die Mahnung fordert den Einbehalt erst nach seinem Tag", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    const mahnen = (today: string) =>
      rechnungen.createDunning(
        actor,
        { invoiceId: rechnung.id, level: 1, dueDate: "2032-01-10", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
        today,
      );
    expect(await mahnen("2026-10-01")).toMatchObject({ open: 11_305_00 });
    await zahlen(rechnung.id, "2026-10-05", 11_305_00);
    await expect(mahnen("2026-11-01")).rejects.toThrow("Der Sicherheitseinbehalt ist erst am 31.08.2031 fällig.");
    expect(await mahnen("2031-09-20")).toMatchObject({ open: 595_00 });
  });

  it("die Übersicht offener Rechnungen nennt dem Kunden den Teil, der erst später fällig ist", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    const zeile = async (today: string) => (await rechnungen.offeneRechnungen(kunde, today))!.rechnungen[0]!;
    expect(await zeile("2026-10-01")).toMatchObject({ open: 11_900_00, ueberfaellig: true, einbehalt: { betrag: 595_00, faellig: ENDE } });
    await zahlen(rechnung.id, "2026-10-05", 11_305_00);
    expect(await zeile("2026-11-01")).toMatchObject({ open: 595_00, dueDate: ENDE, ueberfaellig: false, einbehalt: { betrag: 595_00 } });
    expect(await zeile("2031-09-20")).toMatchObject({ open: 595_00, ueberfaellig: true, einbehalt: null });
  });

  it("die Frist erinnert vor dem Tag und ist mit der Zahlung erledigt", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    await zahlen(rechnung.id, "2026-09-15", 11_305_00);
    expect(await einbehaltFrist("2026-12-01")).toEqual([]);
    expect(await einbehaltFrist("2031-08-10")).toMatchObject([{ datum: ENDE, status: "offen", titel: `Sicherheitseinbehalt aus Rechnung ${rechnung.number}` }]);
    await zahlen(rechnung.id, "2031-08-31", 595_00);
    expect(await einbehaltFrist("2031-09-05")).toMatchObject([{ status: "erledigt" }]);
    expect(await einbehaltFrist("2031-12-31")).toEqual([]);
  });

  it("lässt sich vorzeitig fällig stellen und zurücknehmen; ein zweiter Aufruf ändert nichts", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    await rechnungen.einbehaltFaelligStellen(actor, rechnung.id, "2026-10-01");
    await rechnungen.einbehaltFaelligStellen(actor, rechnung.id, "2026-10-02");
    expect((await inDerListe("2026-10-01", rechnung.id)).raten?.stand[1]).toMatchObject({ dueDate: "2026-10-01", vereinbart: ENDE });
    await rechnungen.einbehaltWiederSpaeter(actor, rechnung.id);
    await rechnungen.einbehaltWiederSpaeter(actor, rechnung.id);
    expect((await inDerListe("2026-10-01", rechnung.id)).raten?.stand[1]).toMatchObject({ dueDate: ENDE });
    const [spur] = await sql`select count(*)::int as n from audit_log where table_name = 'openbuch_retention_releases'`;
    expect(spur!.n).toBe(2);
  });

  it("rechnet den Satz auf die ganze Leistung, auch wenn die Schlussrechnung Abschläge abzieht", async () => {
    const abschlag = await fest(FUENF_PROZENT, { variant: "abschlag", serviceFrom: null, issueDate: "2026-07-01", advanceType: "anzahlung" });
    const schluss = await fest(FUENF_PROZENT, {
      variant: "schluss",
      deducts: [abschlag.id],
      lines: [{ description: "Trockenbauarbeiten", quantity: 1000, unit: "Psch.", unitPrice: 30_000_00, taxRate: 1900 }],
    });
    // Der Abschlag selbst hat keinen, ihn trägt die Schlussrechnung
    expect((await inDerListe("2026-09-10", abschlag.id)).raten).toBeNull();
    expect(schluss.gross).toBe(23_800_00);
    expect((await inDerListe("2026-09-10", schluss.id)).raten?.stand).toMatchObject([{ amount: 22_015_00 }, { amount: 1_785_00 }]);
  });

  it("nach § 13b ist die Grundlage der Nettobetrag, denn die Umsatzsteuer schuldet der Kunde", async () => {
    const rechnung = await fest(FUENF_PROZENT, {
      taxTreatment: "bauleistung_13b",
      lines: [{ description: "Trockenbauarbeiten", quantity: 1000, unit: "Psch.", unitPrice: 10_000_00, taxRate: 0 }],
    });
    expect((await inDerListe("2026-09-10", rechnung.id)).raten?.stand[1]).toMatchObject({ amount: 500_00 });
  });

  it("ein Storno hebt auch den Einbehalt auf", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    await rechnungen.cancelInvoice(actor, rechnung.id, "2026-09-05");
    expect((await inDerListe("2031-09-02", rechnung.id)).listStatus).toBe("storniert");
    expect(await einbehaltFrist("2031-08-10")).toEqual([]);
  });

  it("nach einem Forderungsausfall erinnert nichts mehr an den Einbehalt", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    await zahlen(rechnung.id, "2026-09-15", 11_305_00);
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: rechnung.id, date: "2026-12-01" });
    expect((await inDerListe("2031-08-10", rechnung.id)).listStatus).toBe("ausgebucht");
    expect(await einbehaltFrist("2031-08-10")).toEqual([]);
  });

  it("Suche und Kundenseite nennen den Einbehalt, nicht „Rate 2 von 2“", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    await zahlen(rechnung.id, "2026-09-15", 11_305_00);
    const { contactHistory } = await import("../../archiv/index.ts");
    const { hits } = await rechnungen.searchInvoices({ id: rechnung.id }, { includeDrafts: false });
    const [beleg] = (await contactHistory(kunde, "2026-12-01")).sales.rows as { statusFacts?: unknown }[];
    for (const zeile of [hits[0], beleg!.statusFacts]) expect(invoiceStatusDetail(zeile as never)).toBe("Einbehalt 595,00\u00a0€ bis 31.08.2031");
  });

  it.each([
    ["mit Skonto", FUENF_PROZENT, { skonto: [{ days: 7, percent: 200 }] }, "Skonto und Sicherheitseinbehalt"],
    ["höher als der Zahlbetrag", { retentionAmount: 20_000_00 }, {}, "höher als der Zahlbetrag"],
    ["fällig vor der Rechnung", { retentionPercent: 500, retentionDue: "2026-09-10" }, {}, "erst nach der Rechnung fällig"],
  ] as const)("weist einen Einbehalt %s zurück", async (_fall, einbehalt, felder, meldung) => {
    await expect(fest(einbehalt, felder as unknown as Felder)).rejects.toThrow(meldung);
  });

  it("Ratenzahlung daneben geht nicht, und am festgeschriebenen Einbehalt ändert sich nichts mehr", async () => {
    const rechnung = await fest(FUENF_PROZENT);
    const raten = [
      { dueDate: "2026-11-02", amount: 5_950_00 },
      { dueDate: "2026-12-01", amount: 5_950_00 },
    ];
    await expect(rechnungen.ratenzahlungVereinbaren(actor, { invoiceId: rechnung.id, installments: raten }, "2026-10-01")).rejects.toThrow(
      "steht ein Sicherheitseinbehalt",
    );
    await expect(rechnungen.restFaelligStellen(actor, rechnung.id, "2026-10-01")).rejects.toThrow("keine Ratenzahlung");
    await expect(sql`update openbuch_invoice_extras set retention_amount = 1 where id = ${rechnung.id}`).rejects.toThrow();
  });
});
