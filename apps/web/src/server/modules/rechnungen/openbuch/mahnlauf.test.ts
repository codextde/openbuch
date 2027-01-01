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
  let postfachVoll: boolean | Error = false;
  let dateien: typeof import("../../mail/openbuch/dateien.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    erinnerung = await import("../zahlungserinnerung.ts");
    lauf = await import("./mahnlauf.ts");
    ruecknahme = await import("./mahnung-zuruecknehmen.ts");
    invoices = await import("../index.ts");
    stamm = await import("../../stammdaten/index.ts");
    bank = await import("../../bank/index.ts");
    mail = await import("../../mail/mail.ts");
    dateien = await import("../../mail/openbuch/dateien.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: Gesendet) => {
          if (postfachVoll) throw postfachVoll === true ? new Error("Postfach voll") : postfachVoll;
          gesendet.push(message);
          return transport.sendMail(message);
        },
      };
    });
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate audit_log, mail_log, dunnings, openbuch_dunning_withdrawals, dunning_holds, invoices, invoice_lines, contacts, company,
      bank_accounts, bank_imports, bank_transactions, mail_settings, openbuch_mail_files, openbuch_mail_contents, journal_entries, journal_lines, allocations restart identity cascade`;
    gesendet.length = 0;
    postfachVoll = false;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, bundesland, iban, bic, bank, dunning)
      values (1, 'Max Mustermann', 'Musterstraße 1', '20457', 'Hamburg', 'max@mustermann.example', '+49 40 123456', '22/123/45678', 'HH', ${IBAN}, 'COBADEFFXXX', 'Commerzbank',
        ${JSON.stringify({ baseRate: 152, fees: { "1": 300, "2": 500, "3": 750 }, deadlineDays: 10 })}::text::jsonb)`;
    await zugang();
    konto = (await sql`insert into bank_accounts (name, iban) values ('Geschäftskonto', ${IBAN}) returning id`)[0]!.id as string;
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, added, skipped, warnings, created_at)
      values (${konto}, 'Abruf', ${crypto.randomUUID()}, 'camt053', '2026-09-01', '2027-12-31', 0, 1, '[]'::jsonb, '2028-01-01')`;
  });

  const zugang = () =>
    mail.saveMailSettings(actor, {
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

  async function rechnung(contactId: string, net = 100_000, an = "buchhaltung@nordwerk.example", felder: Record<string, unknown> = {}) {
    const entwurf = await invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: "2026-09-01",
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: net, taxRate: 1900 }],
      ...felder,
    } as never);
    const fertig = await invoices.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
    await invoices.sendInvoiceMail(actor, fertig.id, { to: an, subject: "Rechnung", body: "Anbei die Rechnung." });
    await ohneTrigger(sql, (tx) => tx`update mail_log set created_at = '2026-09-01T10:00:00Z' where kind = 'rechnung'`);
    gesendet.length = 0;
    return fertig;
  }

  const vorlage = (kind: string, body: string, subject = "Mahnung") =>
    mail.saveMailTemplates(actor, { templates: { [`${kind}:de`]: { subject, body } }, namedTemplates: [] } as never);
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
    // Pauschale statt Gebühr (§ 288 Abs. 5 Satz 3 BGB), Zinsen ab Ablauf der ersten Frist: 7 Tage zu 10,52 %
    expect(zweite).toMatchObject({ level: 2, open: 119_000, fee: 0, flatFee: 4_000, interest: 240, total: 123_240 });
    await freigeben("2026-10-09");

    await freigeben("2026-10-26");
    expect(await mahnungen()).toEqual(
      [
        { level: 1, fee: 0, flat_fee: 0, interest: 0, interest_days: 6, open: 119_000, total: 119_000, due_date: "2026-10-02" },
        { level: 2, fee: 0, flat_fee: 4_000, interest: 240, interest_days: 7, open: 119_000, total: 123_240, due_date: "2026-10-19" },
        { level: 3, fee: 500, flat_fee: 4_000, interest: 823, interest_days: 24, open: 119_000, total: 124_323, due_date: "2026-11-05" },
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
    // 7 Tage zu 6,52 %, dazu die Gebühr der Stufe
    const erwartet = { level: 2, fee: 500, flatFee: 0, interest: 149, total: 119_649 };
    expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining(erwartet), expect.objectContaining(erwartet)]);
  });

  it("rechnet mit vereinbartem Zahlungsziel die Zinsen ab der Fälligkeit", async () => {
    await stamm.speichereFirmenMahnplan(actor, { ...ALLE_STUFEN, verzug: "vereinbart" });
    await rechnung(await kontakt("Nordwerk GmbH"));
    await freigeben("2026-09-22");
    // 24 statt 7 Tage
    expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining({ level: 2, interest: 823 })]);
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
    expect(text).toContain("Zusammen sind das 1.827,40 €.");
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

  it("hält nicht an, weil die Bank beim Abruf einen Kontostand von vor einigen Tagen nennt (FinTS, #4348)", async () => {
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Nordwerk GmbH"));
    const abruf = { period_to: "2026-09-15", closing_balance: 10_000, created_at: "2026-09-22T04:00:00Z" };
    await ohneTrigger(sql, (tx) => tx`update bank_imports set ${tx(abruf)}`);
    expect((await liste("2026-09-22")).angehalten).toHaveLength(1);
    await ohneTrigger(sql, (tx) => tx`update bank_imports set format = 'fints'`);
    expect((await liste("2026-09-22")).bereit).toHaveLength(1);
  });

  it("hält an, wenn für Zinsen der Basiszinssatz fehlt", async () => {
    await sql`update company set dunning = ${JSON.stringify({ baseRate: null, fees: { "1": 0, "2": 0, "3": 0 }, deadlineDays: 10 })}::text::jsonb`;
    await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
    await rechnung(await kontakt("Nordwerk GmbH"));
    await freigeben("2026-09-22");
    expect((await liste("2026-10-09")).angehalten).toEqual([expect.objectContaining({ grund: expect.stringMatching(/Basiszinssatz/) })]);
  });

  describe("mit Sicherheitseinbehalt", () => {
    const EINBEHALT = { extras: { retentionPercent: 500, retentionDue: "2026-10-20" } };
    const bar = (invoiceId: string, date: string, amount: number) => bank.createCashInvoiceEntry(actor, { invoiceId, date, amount }, date);

    it("mahnt ihn erst nach seinem Tag und verzinst ihn vorher nicht", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      await rechnung(await kontakt("Nordwerk GmbH"), 100_000, undefined, EINBEHALT);
      expect((await liste("2026-09-22")).bereit).toEqual([expect.objectContaining({ level: 1, open: 113_050, total: 113_050 })]);
      await freigeben("2026-09-22");
      expect(gesendet.at(-1)!.text).toContain("1.130,50");
      expect(gesendet.at(-1)!.text).not.toContain("1.190,00");
      // Wie ohne Einbehalt, nur auf den fälligen Teil: 7 Tage zu 10,52 %
      expect((await liste("2026-10-09")).bereit).toEqual([expect.objectContaining({ level: 2, open: 113_050, interest: 228, total: 117_278 })]);
      await freigeben("2026-10-09");

      // Seit dem 20.10. fehlt auch er: 24 Tage auf 1.130,50 € seit Ablauf der ersten Frist, 6 Tage auf 59,50 €
      const [dritte] = (await liste("2026-10-26")).bereit;
      expect(dritte).toMatchObject({ level: 3, open: 119_000, interest: 782 + 10 });
      await freigeben("2026-10-26");
      expect((await mahnungen()).at(-1)).toMatchObject({ level: 3, open: 119_000, interest: 792, interest_days: 24, total: dritte!.total });
      expect((await sql`select intro from dunnings where level = 3`)[0]!.intro).not.toMatch(/Rate/);
    });

    it("fordert allein den Einbehalt von vorn, ohne Zinsen aus der Zeit davor", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"), 100_000, undefined, EINBEHALT);
      await freigeben("2026-09-22");
      await bar(id, "2026-10-05", 113_050);
      expect((await liste("2026-10-26")).bereit).toEqual([]);
      expect((await liste("2026-10-27")).bereit).toEqual([
        expect.objectContaining({ level: 1, open: 5_950, total: 5_950, dueDate: "2026-10-20", interest: 0, flatFee: 0 }),
      ]);
    });

    it("fragt bei genau 15 % nach der Bauabzugsteuer, statt von selbst zu mahnen", async () => {
      await stamm.speichereFirmenMahnplan(actor, plan({ "1": stufe({ modus: "automatisch" }) }));
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"), 100_000, undefined, EINBEHALT);
      // 85 % von 1.130,50 €
      await bar(id, "2026-09-14", 96_092);
      const bereit = async () => (await liste("2026-09-22")).bereit;
      expect(await bereit()).toEqual([
        expect.objectContaining({ open: 16_958, automatisch: false, pruefen: true, hinweise: [{ text: expect.stringContaining("Bauabzugsteuer") }] }),
      ]);
      await bar(id, "2026-09-15", 1_00);
      expect(await bereit()).toEqual([expect.objectContaining({ open: 16_858, automatisch: true, hinweise: [] })]);
    });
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

  describe("was eine Person ansehen muss", () => {
    const um = (zeit: string, hoechstens?: number) => lauf.runDueMahnlauf(bank.mahnBankstand, new Date(zeit), hoechstens);
    const AUTOMATISCH = plan({ "1": stufe({ modus: "automatisch" }), "2": stufe({ modus: "automatisch", zinsen: true }) });
    /** Der Lauf von gestern: Heute darf ein gescheiterter Versand noch einmal hinaus */
    const versuchtAm = (zeit: string) => ohneTrigger(sql, (tx) => tx`update mail_log set created_at = ${zeit} where kind = 'mahnung'`);
    const NICHTS = { gesendet: 0, fehler: [] };

    it("sendet eine Mahnung nicht noch einmal, wenn der Mailserver sie angenommen haben kann", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      await rechnung(await kontakt("Nordwerk GmbH"));
      postfachVoll = Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" });
      expect((await um("2026-09-22T08:00:00Z")).fehler).toEqual([expect.stringMatching(/schon angenommen/)]);
      await versuchtAm("2026-09-22T08:00:01Z");
      postfachVoll = false;
      for (const tag of ["23", "24", "25"]) expect(await um(`2026-09-${tag}T08:00:00Z`)).toEqual(NICHTS);
      expect(gesendet).toEqual([]);
      expect((await liste("2026-09-23")).nichtGesendet).toEqual([
        expect.objectContaining({ unterbrochen: true, automatisch: false, grund: expect.stringMatching(/ungewiss.*Gesendet/) }),
      ]);
      // Nach ihrer Frist geht auch keine höhere Stufe von selbst hinaus
      expect(await um("2026-10-09T08:00:00Z")).toEqual(NICHTS);
      expect((await liste("2026-10-09")).angehalten).toEqual([expect.objectContaining({ level: 1, grund: expect.stringMatching(/ungewiss.*Frist ist um/) })]);
      expect(await mahnungen()).toHaveLength(1);
    });

    it("erkennt den ungewissen Versand auch an Protokollzeilen ohne gespeicherten Inhalt", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
      postfachVoll = Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" });
      await um("2026-09-22T08:00:00Z");
      await leeren(sql)`truncate openbuch_mail_contents cascade`;
      expect((await invoices.dunningsFor([id]))[0]!.nieGesendet).toBe(false);
      expect((await liste("2026-09-23")).nichtGesendet).toEqual([expect.objectContaining({ unterbrochen: true })]);
    });

    it("macht nach einem Ausfall des Postfachs mit derselben Stufe und neuer Frist weiter", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      await rechnung(await kontakt("Nordwerk GmbH"));
      postfachVoll = true;
      await um("2026-09-22T08:00:00Z");
      await versuchtAm("2026-09-22T08:00:01Z");
      postfachVoll = false;
      // Die Frist der nie gesendeten Erinnerung lief am 2.10. ab
      expect(await um("2026-10-12T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      expect(gesendet[0]!.subject).toMatch(/^Zahlungserinnerung/);
      expect((await mahnungen()).map((m) => [m.level, m.due_date])).toEqual([
        [1, "2026-10-02"],
        [1, "2026-10-22"],
      ]);
      expect((await liste("2026-10-28")).bereit).toEqual([]);
      expect((await liste("2026-10-29")).bereit).toEqual([expect.objectContaining({ level: 2 })]);
    });

    it("hält den wahren Grund fest, wenn schon vor dem Senden etwas scheitert, und versucht es am nächsten Tag erneut", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      await rechnung(await kontakt("Nordwerk GmbH"));
      const aufrufe = { n: 0 };
      // Der Zugang verschwindet zwischen dem Erstellen der Mahnung und dem Senden
      const ohneZugang = {
        ...bank.mahnBankstand,
        wartendeEingaenge: async () => {
          aufrufe.n += 1;
          if (aufrufe.n === 3) await leeren(sql)`truncate mail_settings cascade`;
          return new Set<string>();
        },
      };
      expect((await lauf.runDueMahnlauf(ohneZugang, new Date("2026-09-22T08:00:00Z"))).fehler).toEqual([expect.stringMatching(/E-Mail-Zugang/)]);
      expect((await liste("2026-09-22")).nichtGesendet).toEqual([
        expect.objectContaining({ unterbrochen: false, grund: expect.stringMatching(/kein E-Mail-Zugang/) }),
      ]);
      await versuchtAm("2026-09-22T08:00:01Z");
      await zugang();
      expect(await um("2026-09-23T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      expect(await mahnungen()).toHaveLength(1);
    });

    it("schickt eine zurückgenommene Stufe nicht von selbst noch einmal", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
      await um("2026-09-22T08:00:00Z");
      const [erste] = await invoices.dunningsFor([id]);
      await ruecknahme.withdrawDunning(actor, { id: erste!.id, reason: "Reklamation" }, "2026-09-22");
      gesendet.length = 0;
      for (const zeit of ["2026-09-22T09:00:00Z", "2026-09-23T08:00:00Z", "2026-10-12T08:00:00Z"]) expect(await um(zeit)).toEqual(NICHTS);
      expect(gesendet).toEqual([]);
      // Eine Person kann sie weiter freigeben, sieht aber den Grund
      expect((await liste("2026-09-23")).bereit).toEqual([
        expect.objectContaining({
          level: 1,
          automatisch: false,
          pruefen: true,
          hinweise: [{ text: "Die Zahlungserinnerung vom 22.09.2026 ist zurückgenommen: Reklamation" }],
        }),
      ]);
    });

    it("nimmt die Rechnung mit der Rücknahme auf Wunsch bis zu einem Tag vom Mahnen aus", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
      await freigeben("2026-09-22");
      const [erste] = await invoices.dunningsFor([id]);
      const eingabe = { id: erste!.id, reason: "Reklamation" };
      await expect(ruecknahme.withdrawDunning(actor, { ...eingabe, holdUntil: "2026-09-21" }, "2026-09-22")).rejects.toThrow(/Vergangenheit/);
      expect((await invoices.dunningsFor([id]))[0]!.withdrawnAt).toBeNull();
      await ruecknahme.withdrawDunning(actor, { ...eingabe, holdUntil: "2026-10-31" }, "2026-09-22");
      expect((await liste("2026-10-12")).angehalten).toEqual([expect.objectContaining({ grund: "Nicht mahnen bis 31.10.2026." })]);
      expect((await liste("2026-11-02")).bereit).toHaveLength(1);
    });

    it("mahnt an die Adresse des Kunden für Mahnungen, nicht an die der Rechnung", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const wege = (...paare: [string, string][]) => ({ kommunikation: paare.map(([zweck, wert]) => ({ art: "email", zweck, wert })) });
      await rechnung(
        await kontakt("Nordwerk GmbH", wege(["e-rechnung", "e-rechnung@nordwerk.example"], ["mahnungen", "mahnungen@nordwerk.example"])),
        100_000,
        "e-rechnung@nordwerk.example",
      );
      expect(await um("2026-09-22T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      expect(gesendet.map((m) => m.to)).toEqual(["mahnungen@nordwerk.example"]);
    });

    it("lässt eine Person entscheiden, wenn die Rechnung an eine andere Adresse ging", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const kontaktId = await kontakt("Nordwerk GmbH", { email: "info@nordwerk.example" });
      await rechnung(kontaktId, 100_000, "chef@privat.example");
      expect(await um("2026-09-22T08:00:00Z")).toEqual(NICHTS);
      const { bereit } = await liste("2026-09-22");
      expect(bereit).toEqual([
        expect.objectContaining({
          empfaenger: "info@nordwerk.example",
          automatisch: false,
          pruefen: true,
          hinweise: [{ text: expect.stringMatching(/ging an chef@privat\.example, die Mahnung ginge an info@nordwerk\.example/), kontaktId }],
        }),
      ]);
      await freigeben("2026-09-22");
      expect(gesendet.map((m) => m.to)).toEqual(["info@nordwerk.example"]);
    });

    it("sendet nach einem Zustellbericht nichts mehr von selbst, bis ihn jemand abhakt; bei einer gemeinsamen E-Mail gilt er für jede Mahnung", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const kunde = await kontakt("Nordwerk GmbH");
      const [a, b] = [await rechnung(kunde), await rechnung(kunde, 50_000)];
      await um("2026-09-22T08:00:00Z");
      expect(gesendet).toHaveLength(1);
      await sql`update mail_settings set bounce_check = true`;
      const [{ message_id: messageId }] = (await sql`select message_id from mail_log where kind = 'mahnung'`) as unknown as [{ message_id: string }];
      const report = { messageId, failed: ["buchhaltung@nordwerk.example"] };
      const { runDueBounceCheck } = await import("../../mail/index.ts");
      const scan = async () => ({ uidValidity: 1, lastUid: 1, reports: [{ report, receivedAt: new Date("2026-09-22T08:05:00Z") }] });
      expect(await runDueBounceCheck(new Date(), scan)).toEqual({ found: 2 });

      expect(await um("2026-10-09T08:00:00Z")).toEqual(NICHTS);
      expect((await liste("2026-10-09")).bereit).toEqual(
        [a, b].map(({ id }) =>
          expect.objectContaining({
            id,
            pruefen: true,
            hinweise: [{ text: "Eine Mahnung kam laut Zustellbericht vom 22.09.2026 nicht an: buchhaltung@nordwerk.example.", kontaktId: kunde }],
          }),
        ),
      );

      // Zurückgenommen geht sie nicht noch einmal hinaus: Der Hinweis zu ihr ist erledigt, der zur Rücknahme steht da
      await ruecknahme.withdrawDunning(actor, { id: (await invoices.dunningsFor([a!.id]))[0]!.id, reason: "Irrtum" }, "2026-09-23");
      expect((await invoices.undeliveredMails()).map((m) => m.id)).toEqual([b!.id]);
      const [bericht] = await invoices.undeliveredMailsOf({ kind: "rechnung", id: b!.id });
      await invoices.dismissUndelivered(actor, { kind: "rechnung", id: b!.id }, bericht!.bounceIds);
      expect(await um("2026-10-09T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
    });

    it("sagt bei einer ungeklärten Kundenart, dass die Regeln für Verbraucher gelten", async () => {
      await stamm.speichereFirmenMahnplan(actor, plan({ "1": stufe(), "2": stufe({ zinsen: true, pauschale: true }) }));
      const kontaktId = await kontakt("Unklar", { kundenart: "ungeklaert" });
      await rechnung(kontaktId);
      expect((await liste("2026-09-22")).bereit[0]!.hinweise).toEqual([]);
      await freigeben("2026-09-22");
      expect((await liste("2026-10-09")).bereit).toEqual([
        expect.objectContaining({ pruefen: false, hinweise: [{ text: expect.stringMatching(/Kundenart ist nicht geklärt.*Verbraucher/), kontaktId }] }),
      ]);
    });

    it("rechnet Zinsen über den Jahreswechsel mit beiden Sätzen und hält an, solange der neue fehlt", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      await rechnung(await kontakt("Nordwerk GmbH"));
      await freigeben("2026-09-22");
      expect((await liste("2027-01-15")).angehalten).toEqual([
        expect.objectContaining({ level: 2, grund: expect.stringMatching(/Basiszinssatz.*ab 01\.01\.2027/) }),
      ]);
      const mahnwesen = { baseRate: 202, baseRateSince: "2027-01", baseRates: { "2026-07": 152 }, fees: { "1": 0, "2": 0, "3": 0 }, deadlineDays: 10 };
      await sql`update company set dunning = ${JSON.stringify(mahnwesen)}::text::jsonb`;
      // 90 Tage zu 10,52 % bis Silvester, danach 15 Tage zu 11,02 %
      expect((await liste("2027-01-15")).bereit).toEqual([expect.objectContaining({ level: 2, interest: 3_087 + 539 })]);
      expect(await freigeben("2027-01-15")).toEqual([expect.objectContaining({ versand: { status: "gesendet" } })]);
      expect((await mahnungen())[1]).toMatchObject({ interest: 3_626, interest_days: 105, total: 119_000 + 4_000 + 3_626 });
    });

    it("hält an, bevor eine E-Mail mit leeren Platzhaltern entsteht", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      await vorlage("mahnung-1", "Zu Händen {ansprechpartner}\n\nBezahlen:\n{zahlungslink}\n\nGruß");
      const [ohne, mit] = [await kontakt("Ohne GmbH"), await kontakt("Mit GmbH", { email: "mit@example.com" })];
      const mara = await stamm.createContactPerson(actor, mit, { name: "Mara Beispiel", email: "", telefon: "", funktion: "" } as never);
      await rechnung(ohne);
      await rechnung(mit, 100_000, "mit@example.com", { contactPersonId: mara });
      expect(await um("2026-09-22T08:00:00Z")).toEqual({ gesendet: 1, fehler: [] });
      // Ohne Zahlungslink entfällt nur dessen Zeile mit ihrer Ankündigung
      expect(gesendet[0]).toMatchObject({ to: "mit@example.com", text: expect.stringMatching(/^Zu Händen Mara Beispiel\n\nGruß/) });
      expect((await liste("2026-09-22")).angehalten).toEqual([
        expect.objectContaining({ customer: "Ohne GmbH", grund: expect.stringMatching(/„Zahlungserinnerung“.*\{ansprechpartner\}/) }),
      ]);
      expect(await mahnungen()).toHaveLength(1);
    });

    it("prüft die Platzhalter auch in der gemeinsamen E-Mail und die Größe der Anhänge, bevor eine Mahnung entsteht", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const kunde = await kontakt("Nordwerk GmbH");
      await rechnung(kunde);
      await rechnung(kunde, 50_000);
      await vorlage("sammelmahnung", "Hallo {vorname}, {rechnungen}");
      expect((await liste("2026-09-22")).angehalten.map((e) => e.grund)).toEqual([
        expect.stringMatching(/Mehrere Mahnungen.*\{vorname\}/),
        expect.stringMatching(/Mehrere Mahnungen/),
      ]);
      await mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
      expect((await liste("2026-09-22")).bereit).toHaveLength(2);
      const pdf = Buffer.from("%PDF-1.4\n%%EOF");
      await dateien.addMailFile(actor, { bytes: pdf, filename: "AGB.pdf" }, { kind: "mahnung-1", language: "de", templateId: null }).catch(() => null);
      await sql`update openbuch_mail_files set size = ${21 * 1024 * 1024}`;
      expect((await liste("2026-09-22")).angehalten.map((e) => e.grund)).toEqual([expect.stringMatching(/20 MB/), expect.stringMatching(/20 MB/)]);
      expect(await um("2026-09-22T08:00:00Z")).toEqual(NICHTS);
      expect(await mahnungen()).toEqual([]);
    });

    it("listet eine übernommene Mahnung ohne Frist unter „Angehalten“", async () => {
      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      const { id } = await rechnung(await kontakt("Nordwerk GmbH"));
      await ohneTrigger(sql, async (tx) => {
        const imp = crypto.randomUUID();
        const [v] =
          await tx`insert into lexoffice_vouchers (lexoffice_id, source, import_id, type, direction, date, status, net, tax, gross, taxes, categories, raw)
          values ('invoice/1', 'sevdesk', ${imp}, 'invoice', 'einnahme', '2026-09-01', 'open', 100000, 19000, 119000, '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) returning id`;
        await tx`insert into legacy_dunnings (external_id, source, import_id, invoice_external_id, level, number, date, status, contact_name, currency, raw)
          values ('mahnung/1', 'sevdesk', ${imp}, 'invoice/1', 1, 'MA-1', '2026-09-20', 'sent', 'Nordwerk', 'EUR', '{}'::jsonb)`;
        await tx`update invoices set lexoffice_voucher_id = ${v!.id} where id = ${id}`;
      });
      const { angehalten } = await liste("2026-10-12");
      await leeren(sql)`truncate legacy_dunnings, lexoffice_vouchers cascade`;
      expect(angehalten).toEqual([expect.objectContaining({ level: 2, grund: expect.stringMatching(/vom 20\.09\.2026 nennt keine Zahlungsfrist/) })]);
    });

    it("verteilt viele E-Mails auf mehrere Läufe und nennt ihre Zahl, bevor der Plan gespeichert ist", async () => {
      await rechnung(await kontakt("Nordwerk GmbH"));
      const elbe = await kontakt("Elbdruck GmbH", { email: "elbdruck@example.com" });
      await rechnung(elbe, 20_000, "elbdruck@example.com");
      await rechnung(elbe, 30_000, "elbdruck@example.com");
      const vorschau = (p: Mahnplan, kunde: string | null = null) => lauf.mahnlaufVorschau(p, kunde, bank.mahnBankstand, "2026-09-22");
      expect(await vorschau(AUTOMATISCH)).toEqual({ mails: 2, kunden: 2, jeLauf: 25 });
      expect(await vorschau(AUTOMATISCH, elbe)).toEqual({ mails: 1, kunden: 1, jeLauf: 25 });
      expect(await vorschau(ALLE_STUFEN)).toMatchObject({ mails: 0 });
      expect((await liste("2026-09-22")).bereit).toEqual([]);

      await stamm.speichereFirmenMahnplan(actor, AUTOMATISCH);
      await um("2026-09-22T08:00:00Z", 1);
      expect(gesendet).toHaveLength(1);
      await um("2026-09-22T09:00:00Z", 1);
      await um("2026-09-22T10:00:00Z", 1);
      expect(gesendet.map((m) => m.to).toSorted()).toEqual(["buchhaltung@nordwerk.example", "elbdruck@example.com"]);
    });
  });

  describe("gemeinsame E-Mail", () => {
    /** Gibt zwei Rechnungen desselben Kunden frei; `ereignis` geschieht bei der letzten Prüfung unmittelbar vor dem Senden */
    async function freigebenWaehrend(ereignis: (ids: string[]) => Promise<unknown>) {
      const kunde = await kontakt("Nordwerk GmbH");
      const ids = [(await rechnung(kunde)).id, (await rechnung(kunde, 50_000)).id];
      const { bereit } = await liste("2026-09-22");
      const aufrufe = { n: 0 };
      return erinnerung
        .gibErinnerungenFrei(actor, bereit, "2026-09-22", {
          ...bank.mahnBankstand,
          wartendeEingaenge: async () => {
            aufrufe.n += 1;
            if (aufrufe.n === 4) await ereignis(bereit.map((e) => e.id));
            return new Set<string>();
          },
        })
        .then((ergebnis) => ({ ergebnis, ids }));
    }
    const zuruecknehmen = async (rechnungId: string) =>
      ruecknahme.withdrawDunning(actor, { id: (await invoices.dunningsFor([rechnungId]))[0]!.id, reason: "Irrtum" }, "2026-09-22");

    it.each([
      ["zuletzt geprüfte", 1, 1],
      ["schon geprüfte", 0, 0],
    ])("nimmt keine Mahnung mit, die jemand während der Prüfung zurücknimmt: die %s", async (_, welche, mails) => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const { ergebnis } = await freigebenWaehrend((ids) => zuruecknehmen(ids[welche]!));
      expect(ergebnis[welche]).toMatchObject({ versand: { status: "fehlgeschlagen", fehler: expect.stringMatching(/zurückgenommen/) } });
      expect(gesendet).toHaveLength(mails);
      for (const m of gesendet) expect(m.attachments).toHaveLength(1);
    });

    it("bringt die Anhänge der Stufen mit und spricht bei verschiedenen Ansprechpartnern den Kunden an", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const kunde = await kontakt("Nordwerk GmbH");
      const person = (name: string) => stamm.createContactPerson(actor, kunde, { name, email: "", telefon: "", funktion: "" } as never);
      const [mara, jonas] = [await person("Mara Beispiel"), await person("Jonas Muster")];
      await rechnung(kunde, 100_000, undefined, { contactPersonId: mara });
      await freigeben("2026-09-22");
      expect(gesendet[0]!.text).toMatch(/Guten Tag/);
      await rechnung(kunde, 50_000, undefined, { contactPersonId: jonas });
      const { buildRechtstextPdf } = await import("@haben/dokumente");
      const pdf = async (titel: string) => Buffer.from(await buildRechtstextPdf({ titel, firma: "Test", fassung: "1", text: titel, tag: "2026-09-01" }));
      for (const [kind, name] of [
        ["mahnung-1", "AGB"],
        ["mahnung-2", "AGB"],
        ["mahnung-2", "Kontoauszug"],
        ["mahnung-3", "Klage"],
      ] as const) {
        await dateien.addMailFile(actor, { bytes: await pdf(name), filename: `${name}.pdf` }, { kind, language: "de", templateId: null });
      }
      await mail.saveMailTemplates(actor, {
        templates: { "sammelmahnung:de": { subject: "{anzahl} Rechnungen", body: "{anrede} ({ansprechpartner}),\n{rechnungen}" } },
        namedTemplates: [],
      } as never);
      // Der Ansprechpartner fehlt, weil es zwei sind: Ohne Wert geht die Vorlage nicht hinaus
      expect((await liste("2026-10-09")).angehalten.map((e) => e.grund)).toEqual([
        expect.stringMatching(/\{ansprechpartner\}/),
        expect.stringMatching(/\{ansprechpartner\}/),
      ]);
      await mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
      gesendet.length = 0;
      await freigeben("2026-10-09");
      expect(gesendet).toHaveLength(1);
      expect(gesendet[0]!.text).not.toMatch(/Beispiel|Jonas/);
      expect(gesendet[0]!.attachments!.map((a) => a.filename).slice(2)).toEqual(["AGB.pdf", "Kontoauszug.pdf"]);
    });

    it("setzt den Kundenlink nur in den Text, nie in den Betreff oder das Protokoll", async () => {
      await stamm.speichereFirmenMahnplan(actor, ALLE_STUFEN);
      const { savePortalSettings } = await import("../../kundenlinks/index.ts");
      const portal = { baseUrl: "https://kunden.example", linkInMails: true, validDays: 90, imprintUrl: "", privacyUrl: "" };
      await savePortalSettings(actor, { ...portal, active: true });
      try {
        await vorlage("sammelmahnung", "Guten Tag,\n{rechnungen}", "Offen: {rechnungen}");
        const kunde = await kontakt("Nordwerk GmbH");
        await rechnung(kunde);
        await rechnung(kunde, 50_000);
        await freigeben("2026-09-22");
      } finally {
        await savePortalSettings(actor, { ...portal, active: false });
      }
      expect(gesendet[0]!.text.match(/https:\/\/kunden\.example\/k\//g)).toHaveLength(2);
      expect(gesendet[0]!.subject).toMatch(/^Offen: Rechnung .*; Rechnung /);
      expect(gesendet[0]!.subject).not.toContain("/k/");
      const gespeichert = JSON.stringify([
        await sql`select * from mail_log`,
        await sql`select * from audit_log where table_name in ('mail_log', 'openbuch_mail_contents')`,
      ]);
      expect(gespeichert).not.toMatch(/\/k\/[\w-]{20,}/);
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
