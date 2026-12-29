import { MAHNPLAN_AUS, type Mahnplan, type Mahnstufenplan } from "@haben/core";
import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

type Gesendet = { to: string; subject: string; text: string; attachments?: { filename: string }[] };

const IBAN = "DE89370400440532013000";
const actor = "test-user";
const stufe = (werte: Partial<Mahnstufenplan> = {}): Mahnstufenplan => ({ ...MAHNPLAN_AUS.stufen["1"], modus: "vorbereiten", ...werte });
const plan = (stufen: Partial<Mahnplan["stufen"]>, verzug: Mahnplan["verzug"] = "gesetz"): Mahnplan => ({
  stufen: { ...MAHNPLAN_AUS.stufen, ...stufen },
  verzug,
});
const ALLE_STUFEN = plan({ "1": stufe(), "2": stufe({ zinsen: true, pauschale: true }), "3": stufe({ zinsen: true, gebuehr: 4_500, pauschale: true }) });

/*
 * Mahnlauf über alle Stufen: Rechnungen vom 1.9.2026, fällig am 15.9. Erste Stufe ab 22.9. mit 10 Tagen Frist, die nächste sieben
 * Tage nach deren Ablauf.
 */
describe.skipIf(!testDatabaseUrl)("Mahnlauf (Postgres)", () => {
  let erinnerung: typeof import("../zahlungserinnerung.ts");
  let lauf: typeof import("./mahnlauf.ts");
  let ruecknahme: typeof import("./mahnung-zuruecknehmen.ts");
  let invoices: typeof import("../index.ts");
  let stamm: typeof import("../../stammdaten/index.ts");
  let bank: typeof import("../../bank/index.ts");
  let mail: typeof import("../../mail/mail.ts");
  let sql: postgres.Sql;
  let konto: string;
  const gesendet: Gesendet[] = [];
  let postfachVoll = false;

  beforeAll(async () => {
    sql = await setupTestDb();
    erinnerung = await import("../zahlungserinnerung.ts");
    lauf = await import("./mahnlauf.ts");
    ruecknahme = await import("./mahnung-zuruecknehmen.ts");
    invoices = await import("../index.ts");
    stamm = await import("../../stammdaten/index.ts");
    bank = await import("../../bank/index.ts");
    mail = await import("../../mail/mail.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: Gesendet) => {
          if (postfachVoll) throw new Error("Postfach voll");
          gesendet.push(message);
          return transport.sendMail(message);
        },
      };
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate audit_log, mail_log, dunnings, openbuch_dunning_withdrawals, dunning_holds, invoices, invoice_lines, contacts, company,
      bank_accounts, bank_imports, bank_transactions, mail_settings, journal_entries, journal_lines, allocations restart identity cascade`;
    gesendet.length = 0;
    postfachVoll = false;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, bic, bank, dunning)
      values (1, 'Max Mustermann', 'Musterstraße 1', '20457', 'Hamburg', 'max@mustermann.example', '+49 40 123456', '22/123/45678', 'HH', ${IBAN}, 'COBADEFFXXX', 'Commerzbank',
        ${JSON.stringify({ baseRate: 127, fees: { "1": 300, "2": 500, "3": 750 }, deadlineDays: 10 })}::text::jsonb)`;
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "max@mustermann.example",
      reminderTo: "max@mustermann.example",
      remindersEnabled: false,
      reminderDays: [],
    });
    konto = (await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', ${IBAN}) returning id`)[0]!.id as string;
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped, warnings, created_at)
      values (${konto}, 'Abruf', ${crypto.randomUUID()}, 'camt053', '2026-09-01', '2027-12-31', 0, 1, '[]'::jsonb, '2028-01-01')`;
  });

  const kontakt = async (name: string, felder: Record<string, unknown> = {}) =>
    (
      await stamm.createContact(actor, {
        kundennummer: "",
        name,
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "buchhaltung@nordwerk.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
        kundenart: "gmbh",
        ...felder,
      } as never)
    ).id;

  async function rechnung(contactId: string, net = 100_000, an = "buchhaltung@nordwerk.example") {
    const entwurf = await invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: "2026-09-01",
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: net, taxRate: 1900 }],
    } as never);
    const fertig = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    await invoices.sendInvoiceMail(actor, fertig.id, { to: an, subject: "Rechnung", body: "Anbei die Rechnung." });
    await ohneTrigger(sql, (tx) => tx`update mail_log set created_at = '2026-09-01T10:00:00Z' where kind = 'rechnung'`);
    gesendet.length = 0;
    return fertig;
  }

  const liste = (heute: string) => erinnerung.zahlungserinnerungen(heute, bank.mahnBankstand);
  const freigeben = async (heute: string) => erinnerung.gibErinnerungenFrei(actor, (await liste(heute)).bereit, heute, bank.mahnBankstand);
  const mahnungen = async () =>
    (await sql`select level, fee, flat_fee, interest, interest_days, open, total, due_date::text from dunnings order by created_at, level`).map((r) => ({
      ...r,
    }));

  it("führt eine Rechnung durch alle Stufen: Kosten erst im Verzug, nach der letzten Mahnung ist Schluss", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Nordwerk GmbH"));
    expect((await liste("2026-09-21")).bereit).toEqual([]);

    // Zahlungserinnerung: kostenlos, obwohl eine Gebühr eingetragen ist
    expect((await liste("2026-09-22")).bereit).toEqual([expect.objectContaining({ level: 1, open: 119_000, total: 119_000, fee: 0, automatisch: false })]);
    expect(await freigeben("2026-09-22")).toEqual([expect.objectContaining({ versand: { status: "gesendet" } })]);

    // Frist bis 2.10., die nächste Stufe sieben Tage später; dazwischen steht nichts an
    expect((await liste("2026-10-08")).bereit).toEqual([]);
    const [zweite] = (await liste("2026-10-09")).bereit;
    // Pauschale statt Gebühr (§ 288 Abs. 5 Satz 3 BGB), Zinsen ab Ablauf der ersten Frist: 7 Tage zu 10,27 %
    expect(zweite).toMatchObject({ level: 2, open: 119_000, fee: 0, flatFee: 4_000, interest: 234, total: 123_234 });
    await freigeben("2026-10-09");

    await freigeben("2026-10-26");
    expect(await mahnungen()).toEqual(
      [
        { level: 1, fee: 0, flat_fee: 0, interest: 0, interest_days: 6, open: 119_000, total: 119_000, due_date: "2026-10-02" },
        { level: 2, fee: 0, flat_fee: 4_000, interest: 234, interest_days: 7, open: 119_000, total: 123_234, due_date: "2026-10-19" },
        { level: 3, fee: 500, flat_fee: 4_000, interest: 804, interest_days: 24, open: 119_000, total: 124_304, due_date: "2026-11-05" },
      ].map((m) => (m.level === 1 ? { ...m, interest_days: expect.any(Number) } : m)),
    );
    expect(gesendet.map((m) => m.subject)).toEqual([
      expect.stringMatching(/^Zahlungserinnerung zur Rechnung/),
      expect.stringMatching(/^1\. Mahnung zur Rechnung/),
      expect.stringMatching(/^Letzte Mahnung zur Rechnung/),
    ]);
    expect(await liste("2027-06-01")).toEqual({ bereit: [], angehalten: [], nichtGesendet: [] });
  });

  it("verlangt von einem Verbraucher und einem Kunden ohne Kundenart keine Pauschale und nur 5 Punkte über dem Basiszinssatz", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Erika Muster", { kundenart: "privatperson" }));
    await rechnung(await kontakt("Unklar", { kundenart: "ungeklaert", email: "unklar@example.com" }), 100_000, "unklar@example.com");
    await freigeben("2026-09-22");
    // 7 Tage zu 6,27 %, dazu die Gebühr der Stufe
    const erwartet = { level: 2, fee: 500, flatFee: 0, interest: 143, total: 119_643 };
    expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining(erwartet), expect.objectContaining(erwartet)]);
  });

  it("rechnet mit vereinbartem Zahlungsziel die Zinsen ab der Fälligkeit", async () => {
    await stamm.speichereFirmenMahnplan(actor, { ...ALLE_STUFEN, verzug: "vereinbart" });
    await rechnung(await kontakt("Nordwerk GmbH"));
    await freigeben("2026-09-22");
    // 24 statt 7 Tage
    expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining({ level: 2, interest: 804 })]);
  });

  it("schickt mehrere Mahnungen an denselben Kunden in einer E-Mail, auch über verschiedene Stufen, und merkt sie an jeder Rechnung", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    const kunde = await kontakt("Nordwerk GmbH");
    await rechnung(kunde);
    await freigeben("2026-09-22");
    const spaeter = await rechnung(kunde, 50_000);
    await rechnung(await kontakt("Elbdruck GmbH", { email: "elbdruck@example.com" }), 20_000, "elbdruck@example.com");
    const { bereit } = await liste("2026-10-09");
    expect(new Set(bereit.map((e) => e.gruppe)).size).toBe(2);
    expect((await freigeben("2026-10-09")).every((e) => e.versand?.status === "gesendet")).toBe(true);
    expect(gesendet).toHaveLength(2);
    const gemeinsam = gesendet.find((m) => m.to === "buchhaltung@nordwerk.example")!;
    expect(gemeinsam.subject).toBe("2 offene Rechnungen von Max Mustermann");
    expect(gemeinsam.attachments!.map((a) => a.filename)).toEqual([
      expect.stringMatching(/^(Mahnung|Zahlungserinnerung)-/),
      expect.stringMatching(/^(Mahnung|Zahlungserinnerung)-/),
    ]);
    const text = gemeinsam.text.replaceAll("\u00a0", " ");
    expect(text).toContain(`Rechnung ${spaeter.number} vom 01.09.2026: 595,00 €, Zahlungserinnerung, zahlbar bis 19.10.2026`);
    expect(text).toContain("Zusammen sind das 1.827,34 €.");
    expect(await sql`select count(*)::int as n from mail_log where kind = 'mahnung' and ok and invoice_id = ${spaeter.id}`).toEqual([{ n: 1 }]);
    expect(await liste("2026-10-09")).toEqual({ bereit: [], angehalten: [], nichtGesendet: [] });
  });

  it("lässt aus einer gemeinsamen E-Mail weg, was inzwischen bezahlt ist", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    const kunde = await kontakt("Nordwerk GmbH");
    const [erste, zweite] = [await rechnung(kunde), await rechnung(kunde, 50_000)];
    const { bereit } = await liste("2026-09-22");
    // Der Eingang kommt nach dem Erstellen und vor dem Senden: Erst die letzte Prüfung sieht ihn
    const aufrufe = { n: 0 };
    const ergebnis = await erinnerung.gibErinnerungenFrei(actor, bereit, "2026-09-22", {
      ...bank.mahnBankstand,
      wartendeEingaenge: async (rechnungen) => {
        aufrufe.n += 1;
        return new Set(aufrufe.n > 2 && rechnungen.some((r) => r.id === zweite.id) ? [zweite.id] : []);
      },
    });
    expect(new Map(ergebnis.map((e) => [e.id, e.versand?.status]))).toEqual(
      new Map([
        [erste.id, "gesendet"],
        [zweite.id, "fehlgeschlagen"],
      ]),
    );
    expect(gesendet).toEqual([expect.objectContaining({ subject: expect.stringContaining(erste.number!) })]);
  });

  it("hält die nächste Stufe an, wenn OpenBuch die vorige nicht per E-Mail gesendet hat", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
    await invoices.createDunning(
      actor,
      { invoiceId: id, level: 1, dueDate: "2026-10-02", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" } as never,
      "2026-09-22",
    );
    const { bereit, angehalten } = await liste("2026-10-09");
    expect(bereit).toEqual([]);
    expect(angehalten).toEqual([expect.objectContaining({ level: 2, grund: expect.stringMatching(/nicht per E-Mail gesendet/) })]);
  });

  it("hält an, wenn für Zinsen der Basiszinssatz fehlt", async () => {
    await sql`update company set dunning = ${JSON.stringify({ baseRate: null, fees: { "1": 0, "2": 0, "3": 0 }, deadlineDays: 10 })}::text::jsonb`;
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Nordwerk GmbH"));
    await freigeben("2026-09-22");
    expect((await liste("2026-10-09")).angehalten).toEqual([expect.objectContaining({ grund: expect.stringMatching(/Basiszinssatz/) })]);
  });

  it("der eigene Plan eines Kunden geht dem der Firma vor, auch wenn er nichts mahnt", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    const [ruhig, streng] = [await kontakt("Ruhig GmbH"), await kontakt("Streng GmbH", { email: "streng@example.com" })];
    await stamm.speichereKundenMahnplan(actor, ruhig, MAHNPLAN_AUS);
    await stamm.speichereKundenMahnplan(actor, streng, plan({ "1": stufe({ tage: 1, frist: 5 }) }));
    await rechnung(ruhig);
    await rechnung(streng, 100_000, "streng@example.com");
    expect((await liste("2026-09-16")).bereit).toEqual([expect.objectContaining({ customer: "Streng GmbH", frist: 5 })]);
    expect((await liste("2026-10-30")).bereit).toHaveLength(1);
  });

  it("geht nicht hinaus, wenn die angezeigte Summe oder Stufe nicht mehr stimmt", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Nordwerk GmbH"));
    await freigeben("2026-09-22");
    const gestern = (await liste("2026-10-09")).bereit;
    // Am nächsten Tag sind die Zinsen höher
    expect(await erinnerung.gibErinnerungenFrei(actor, gestern, "2026-10-12", bank.mahnBankstand)).toEqual([
      expect.objectContaining({ fehler: expect.stringMatching(/geändert/), versand: null }),
    ]);
    expect(await mahnungen()).toHaveLength(1);
  });

  describe("automatisch", () => {
    const um = (zeit: string) => lauf.runDueMahnlauf(bank.mahnBankstand, new Date(zeit));

    it("sendet nur Stufen auf „automatisch“, werktags am Tag", async () => {
      await stamm.speichereFirmenMahnplan(actor, plan({ "1": stufe({ modus: "automatisch" }), "2": stufe() }));
      await rechnung(await kontakt("Nordwerk GmbH"));
      const nichts = { gesendet: 0, fehler: [] };
      expect(await um("2026-09-22T05:00:00Z")).toEqual(nichts);
      expect(await um("2026-09-22T17:00:00Z")).toEqual(nichts);
      expect(await um("2026-09-26T09:00:00Z")).toEqual(nichts);
      expect(gesendet).toEqual([]);
      expect(await um("2026-09-22T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      expect(await um("2026-09-22T09:00:00Z")).toEqual(nichts);
      expect(await sql`select distinct actor from audit_log where table_name = 'dunnings'`).toEqual([{ actor: "system:mahnlauf" }]);
      // Die 1. Mahnung wartet auf die Freigabe
      expect(await um("2026-10-09T08:00:00Z")).toEqual(nichts);
      expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining({ level: 2, automatisch: false })]);
    });

    it("ist ohne Einstellung aus", async () => {
      await rechnung(await kontakt("Nordwerk GmbH"));
      expect(await um("2026-10-09T08:00:00Z")).toEqual({ gesendet: 0, fehler: [] });
      expect(await mahnungen()).toEqual([]);
    });

    it("versucht einen gescheiterten Versand erst am nächsten Tag erneut, mit derselben Mahnung", async () => {
      await stamm.speichereFirmenMahnplan(actor, plan({ "1": stufe({ modus: "automatisch" }) }));
      await rechnung(await kontakt("Nordwerk GmbH"));
      postfachVoll = true;
      expect((await um("2026-09-22T08:00:00Z")).fehler).toEqual([expect.stringMatching(/Postfach voll/)]);
      await ohneTrigger(sql, (tx) => tx`update mail_log set created_at = '2026-09-22T08:00:01Z' where kind = 'mahnung'`);
      expect(await um("2026-09-22T09:00:00Z")).toEqual({ gesendet: 0, fehler: [] });
      postfachVoll = false;
      expect(await um("2026-09-23T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      expect(await mahnungen()).toHaveLength(1);
    });
  });

  describe("Mahnung zurücknehmen", () => {
    it("zählt danach nicht mehr für die Stufe, bleibt aber mit Grund stehen", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
      await freigeben("2026-09-22");
      const [vorher] = await invoices.dunningsFor([id]);
      await expect(ruecknahme.withdrawDunning(actor, { id: vorher!.id, reason: "  " })).rejects.toThrow();
      await ruecknahme.withdrawDunning(actor, { id: vorher!.id, reason: "Zahlung lag schon vor" });
      expect(await invoices.dunningsFor([id])).toEqual([
        expect.objectContaining({ id: vorher!.id, withdrawnReason: "Zahlung lag schon vor", withdrawnAt: expect.any(Date) }),
      ]);
      expect(await invoices.schonGemahnt(id, await invoices.dunningsFor([id]), "2026-10-09")).toBe(false);
      await expect(ruecknahme.withdrawDunning(actor, { id: vorher!.id, reason: "noch einmal" })).rejects.toThrow(/schon zurückgenommen/);
      await expect(sql`update openbuch_dunning_withdrawals set reason = 'x'`).rejects.toThrow();
      // Beim nächsten Lauf beginnt die Rechnung wieder mit der Zahlungserinnerung
      expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining({ level: 1, total: 119_000 })]);
      expect((await invoices.dunningDraft(id, "2026-10-09"))!.level).toBe(1);
    });

    it("geht nicht mehr hinaus; der Kunde bekommt auf Wunsch Bescheid", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const { id, number } = await rechnung(await kontakt("Nordwerk GmbH"));
      await freigeben("2026-09-22");
      const [mahnung] = await invoices.dunningsFor([id]);
      await expect(ruecknahme.ruecknahmeMailDraft(mahnung!.id)).rejects.toThrow(/nicht zurückgenommen/);
      await ruecknahme.withdrawDunning(actor, { id: mahnung!.id, reason: "Irrtum" });
      gesendet.length = 0;
      const { to, subject, body } = await ruecknahme.ruecknahmeMailDraft(mahnung!.id);
      expect(subject).toBe(`Zahlungserinnerung zur Rechnung ${number} zurückgenommen`);
      expect(body).toContain("unsere Zahlungserinnerung vom 22.09.2026");
      expect(body).not.toMatch(/Irrtum|\{/);
      await expect(invoices.sendDunningMail(actor, mahnung!.id, { to, subject, body }, "2026-09-23")).rejects.toThrow(/zurückgenommen/);
      expect(await ruecknahme.sendRuecknahmeMail(actor, mahnung!.id, { to, subject, body })).toMatchObject({ ok: true });
      expect((await invoices.mailsForInvoice(id)).map((m) => m.kind)).toContain("ruecknahme");
      expect(gesendet).toHaveLength(1);
    });
  });
});
