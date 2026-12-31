import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import type { DraftInput } from "../draft-schema.ts";
import type { RecurringInput } from "../recurring.ts";

type Gesendet = { to: string; subject: string; text: string; attachments?: { filename: string }[] };

const actor = "test-user";

describe.skipIf(!testDatabaseUrl)("Wiederkehrende Rechnungen: Zeitraum, E-Mail, Herkunft und Suche (Postgres)", () => {
  let belege: typeof import("../index.ts");
  let stamm: typeof import("../../stammdaten/index.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const gesendet: Gesendet[] = [];

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("../index.ts");
    stamm = await import("../../stammdaten/index.ts");
    const { setMailTransportForTests } = await import("../../mail/mail.ts");
    setMailTransportForTests(() => ({ sendMail: async (message) => void gesendet.push(message as Gesendet) }));
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    gesendet.length = 0;
    await leeren(sql)`truncate openbuch_mail_content_files, openbuch_mail_contents, openbuch_mail_files, mail_log, mail_settings, journal_lines,
      journal_entries, invoice_lines, invoices, recurring_invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    const { saveMailSettings } = await import("../../mail/mail.ts");
    await saveMailSettings(actor, {
      ...{ host: "smtp.example.com", port: 465, secure: true, username: "max", password: "geheim" },
      ...{ fromAddress: "max@testfirma.example", reminderTo: "max@testfirma.example", remindersEnabled: false, reminderDays: [] },
    });
    contactId = await kontakt("Nordwerk Software GmbH");
  });

  const kontakt = async (name: string, email = "kunde@nordwerk.example") =>
    (
      await stamm.createContact(actor, {
        kundennummer: "",
        name,
        ...{ strasse: "Hafenstraße 5", plz: "20457", ort: "Hamburg", land: "DE" },
        ...{ email, ustId: "", iban: "", leitwegId: "", defaultFormat: null },
      })
    ).id;

  const POSITION = { description: "Wartung {monat} {jahr}", quantity: 1000, unit: "Psch.", unitPrice: 50_000, taxRate: 1900 } as const;
  const vorlage = (patch: Partial<RecurringInput> = {}): RecurringInput => ({
    ...{ name: "Wartung Nordwerk", active: true, contactId, format: "zugferd", paymentTermDays: 14, note: "", taxTreatment: "regulaer", exemptionReason: "" },
    lines: [POSITION],
    ...{ recurrence: "P1M", nextDate: "2026-09-10", endDate: null, servicePeriod: "laufend", mode: "festschreiben", sendByMail: true },
    ...patch,
  });
  const anlegen = async (patch: Partial<RecurringInput> = {}) => (await belege.createRecurring(actor, belege.recurringInputSchema.parse(vorlage(patch)))).id;
  const lauf = (heute = "2026-09-10") => belege.runDueRecurring(heute, kleinunternehmerStand);
  const meldung = async (id: string) => (await sql`select last_error from recurring_invoices where id = ${id}`)[0]!.last_error as string | null;
  const benannteVorlage = async (body: string, language: "de" | "en" = "de") => {
    const id = crypto.randomUUID();
    const { saveMailTemplates } = await import("../../mail/mail.ts");
    await saveMailTemplates(actor, { templates: {}, namedTemplates: [{ id, name: "Wartung", kind: "rechnung", language, subject: "Wartung {nummer}", body }] });
    return id;
  };

  describe("Zeitraum ab dem Rechnungstag", () => {
    it.each([
      ["ab-termin", "P1M", "2026-09-10", "2026-10-09"],
      ["bis-termin", "P1M", "2026-08-10", "2026-09-09"],
      ["ab-termin", "P3M", "2026-09-10", "2026-12-09"],
      ["ab-termin", "P1Y", "2026-09-10", "2027-09-09"],
      ["bis-termin", "P1Y", "2025-09-10", "2026-09-09"],
    ] as const)("%s bei %s", async (servicePeriod, recurrence, von, bis) => {
      await anlegen({ servicePeriod, recurrence, mode: "entwurf", sendByMail: false });
      expect(await lauf()).toMatchObject({ created: 1, errors: [] });
      expect(await sql`select service_from::text as von, service_to::text as bis from invoices`).toEqual([{ von, bis }]);
    });

    it("schließt am Monatsende lückenlos an, weil der Ankertag zählt", async () => {
      await anlegen({ servicePeriod: "ab-termin", nextDate: "2026-12-31", mode: "entwurf", sendByMail: false });
      await lauf("2027-03-31");
      const rows = await sql`select service_from::text as von, service_to::text as bis from invoices order by issue_date`;
      expect(rows).toEqual([
        { von: "2026-12-31", bis: "2027-01-30" },
        { von: "2027-01-31", bis: "2027-02-27" },
        { von: "2027-02-28", bis: "2027-03-30" },
        { von: "2027-03-31", bis: "2027-04-29" },
      ]);
    });
  });

  describe("E-Mail je Vorlage", () => {
    it("nimmt ohne Wahl die Standardvorlage", async () => {
      await anlegen();
      expect(await lauf()).toMatchObject({ mailed: 1, errors: [] });
      expect(gesendet[0]).toMatchObject({ to: "kunde@nordwerk.example", subject: "Rechnung 2026-001 von Testfirma" });
    });

    it("nimmt die benannte Vorlage mit ihren Anhängen", async () => {
      const id = await benannteVorlage("Anbei die Wartung über {betrag}.");
      const { buildRechtstextPdf } = await import("@haben/dokumente");
      const pdf = Buffer.from(await buildRechtstextPdf({ titel: "Plan", firma: "Testfirma", fassung: "1", text: "Plan", tag: "2026-09-01" }));
      const { addMailFile } = await import("../../mail/openbuch/dateien.ts");
      await addMailFile(actor, { bytes: pdf, filename: "Wartungsplan.pdf" }, { kind: "rechnung", language: "de", templateId: id });
      await anlegen({ mail: { art: "vorlage", id } });
      expect(await lauf()).toMatchObject({ mailed: 1, errors: [] });
      expect(gesendet[0]!.subject).toBe("Wartung 2026-001");
      expect(gesendet[0]!.text.replaceAll("\u00a0", " ")).toContain("Anbei die Wartung über 595,00 €.");
      expect(gesendet[0]!.attachments!.map((a) => a.filename)).toContain("Wartungsplan.pdf");
    });

    it("setzt im eigenen Text auch den Zeitraum ein", async () => {
      await anlegen({ mail: { art: "text", subject: "Wartung {zeitraum}", body: "Hallo {kunde}, anbei {nummer} für {monat}." }, servicePeriod: "vorher" });
      expect(await lauf()).toMatchObject({ mailed: 1, errors: [] });
      expect(gesendet[0]!.subject).toBe("Wartung August 2026");
      expect(gesendet[0]!.text).toContain("Hallo Nordwerk Software GmbH, anbei 2026-001 für August.");
    });

    it("sendet nichts, wenn ein Platzhalter keinen Wert hat, und meldet es; die Rechnung steht trotzdem", async () => {
      const id = await anlegen({ mail: { art: "text", subject: "Rechnung {nummer}", body: "Bezahle hier: {zahlungslink}" } });
      const ergebnis = await lauf();
      expect(ergebnis).toMatchObject({ finalized: 1, mailed: 0 });
      expect(ergebnis.errors[0]).toContain("{zahlungslink}");
      expect(gesendet).toEqual([]);
      expect(await sql`select status, number from invoices`).toEqual([{ status: "final", number: "2026-001" }]);
      expect(await meldung(id)).toMatch(/nicht versendet|Sende die Rechnung von Hand/);
    });

    it("lässt ohne Zahlungslink nur dessen Zeile weg, statt die E-Mail liegen zu lassen", async () => {
      await anlegen({ mail: { art: "text", subject: "Rechnung {nummer}", body: "Anbei {nummer}.\n\nBezahle hier:\n{zahlungslink}\n\nGruß" } });
      expect(await lauf()).toMatchObject({ finalized: 1, mailed: 1, errors: [] });
      expect(gesendet[0]!.text).toMatch(/^Anbei 2026-001\.\n\nGruß/);
    });

    it("sendet nichts, wenn die gewählte Vorlage gelöscht ist", async () => {
      const id = await anlegen({ mail: { art: "vorlage", id: await benannteVorlage("Text") } });
      const { saveMailTemplates } = await import("../../mail/mail.ts");
      await saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
      expect(await lauf()).toMatchObject({ finalized: 1, mailed: 0 });
      expect(gesendet).toEqual([]);
      expect(await meldung(id)).toContain("E-Mail-Vorlage");
    });

    it("weist beim Speichern unbekannte Platzhalter und Vorlagen einer anderen Sprache ab", async () => {
      await expect(anlegen({ mail: { art: "text", subject: "Hallo {stufe}", body: "Text" } })).rejects.toThrow("{stufe} gibt es in der E-Mail nicht.");
      await expect(anlegen({ mail: { art: "vorlage", id: await benannteVorlage("Text", "en") } })).rejects.toThrow("in der Sprache des Kunden");
      expect(await sql`select 1 from recurring_invoices`).toHaveLength(0);
    });

    it("fasst Vorlagen eines Termins nur mit demselben E-Mail-Text zusammen", async () => {
      const text = { art: "text" as const, subject: "Rechnung {nummer}", body: "Text" };
      await anlegen({ name: "A", mail: text });
      await anlegen({ name: "B", mail: text });
      await anlegen({ name: "C" });
      expect(await lauf()).toMatchObject({ created: 2, mailed: 2, errors: [] });
    });

    it("lässt den Text stehen, wenn das Speichern keinen nennt, und nimmt ihn mit null zurück", async () => {
      const text = { art: "text" as const, subject: "Betreff", body: "Text" };
      const id = await anlegen({ mail: text });
      await belege.updateRecurring(actor, id, belege.recurringInputSchema.parse(vorlage({ name: "Neu" })));
      expect(await belege.serienmailVon(id)).toEqual(text);
      await belege.updateRecurring(actor, id, belege.recurringInputSchema.parse(vorlage({ mail: null })));
      expect(await belege.serienmailVon(id)).toBeNull();
    });

    it("zeigt die E-Mail der nächsten Rechnung vorab und nennt fehlende Werte", async () => {
      const vorschau = (text: string) =>
        belege.serienmailVorschau(
          belege.serienmailVorschauSchema.parse({
            ...vorlage({ servicePeriod: "ab-termin" }),
            ...{ intro: "", priceMode: "netto" },
            mail: { art: "text", subject: "{art} {nummer}", body: text },
          }),
          "2026-09-01",
        );
      expect(await vorschau("Zeitraum {zeitraum}, fällig {faellig}, {betrag}")).toMatchObject({
        to: "kunde@nordwerk.example",
        subject: "Rechnung [Nummer]",
        body: expect.stringContaining("fällig 24.09.2026"),
        problem: null,
      });
      expect((await vorschau("{zahlungslink}")).problem).toContain("{zahlungslink}");
      expect(await vorschau("Anbei die Rechnung.\n{zahlungslink}")).toMatchObject({ problem: null, hinweis: expect.stringContaining("{zahlungslink}") });
      expect((await vorschau("{kundennummer}")).problem).toContain("{kundennummer}");
      expect(await sql`select 1 from invoices`).toHaveLength(0);
    });
  });

  describe("Als wiederkehrende Rechnung", () => {
    const rechnung = async (patch: Partial<DraftInput> = {}) => {
      const { id } = await belege.createDraft(actor, {
        ...{ contactId, paymentTermDays: 21, format: "xrechnung-cii", issueDate: "2026-09-10", serviceFrom: "2026-09-01", serviceTo: "2026-09-30" },
        intro: "Leistungen September 2026",
        note: "Danke",
        lines: [{ ...POSITION, description: "Wartung September 2026" }],
        ...patch,
      });
      return (await belege.finalizeInvoice(actor, id, kleinunternehmerStand)).id;
    };

    it("übernimmt Kunde, Positionen, Texte und Zahlungsziel; Monat und Rhythmus kommen aus dem Leistungszeitraum", async () => {
      const id = await rechnung();
      const { vorlage: neu, hinweise, number } = await belege.rechnungsTemplate(id, "2026-12-01");
      expect(number).toBe("2026-001");
      expect(hinweise).toEqual(["Aus „Leistungen September 2026“ wird „Leistungen {zeitraum}“.", "Aus „Wartung September 2026“ wird „Wartung {zeitraum}“."]);
      expect(neu).toMatchObject({
        ...{ contactId, paymentTermDays: 21, format: "xrechnung-cii", recurrence: "P1M", servicePeriod: "laufend", nextDate: "2026-12-10" },
        ...{ name: "Wartung", intro: "Leistungen {zeitraum}", note: "Danke" },
        lines: [{ description: "Wartung {zeitraum}", quantity: 1000, unitPrice: 50_000, taxRate: 1900 }],
      });
      const gespeichert = await belege.createRecurring(actor, belege.recurringInputSchema.parse({ ...vorlage(), ...neu, mode: "entwurf", sendByMail: false }));
      await belege.runDueRecurring("2026-12-10", kleinunternehmerStand);
      const rows =
        await sql`select l.description, i.intro from invoices i join invoice_lines l on l.invoice_id = i.id where i.recurring_id = ${gespeichert.id}`;
      expect(rows).toEqual([{ description: "Wartung Dezember 2026", intro: "Leistungen Dezember 2026" }]);
    });

    it("lässt ein festes Datum im Text stehen", async () => {
      const id = await rechnung({ intro: "Nach dem Vertrag vom 15. September 2026", lines: [{ ...POSITION, description: "Hosting" }] });
      const { vorlage: neu, hinweise } = await belege.rechnungsTemplate(id, "2026-12-01");
      expect(neu.intro).toBe("Nach dem Vertrag vom 15. September 2026");
      expect(hinweise).toEqual([]);
    });

    it("übernimmt Skonto und Anhänge der Rechnung und nennt, was die Vorlage nicht kennt", async () => {
      const skonto = [{ days: 7, percent: 300 }];
      const adresse = { name: "Lager", adresszusatz: "", strasse: "Hafen 1", plz: "20457", ort: "Hamburg", land: "DE" };
      const { id } = await belege.createDraft(actor, {
        ...{ contactId, paymentTermDays: 21, format: "xrechnung-cii", issueDate: "2026-09-10", serviceFrom: "2026-09-01", serviceTo: "2026-09-30", note: "" },
        ...{ skonto, deliveryAddress: adresse, lines: [{ ...POSITION, description: "Hosting" }] },
      } as never);
      const { buildRechtstextPdf } = await import("@haben/dokumente");
      const pdf = Buffer.from(await buildRechtstextPdf({ titel: "AGB", firma: "Testfirma", fassung: "1", text: "AGB", tag: "2026-09-01" }));
      await belege.addInvoiceAttachment(actor, id, { bytes: pdf, filename: "AGB.pdf" });
      const { vorlage: neu, hinweise } = await belege.rechnungsTemplate(id, "2026-09-11");
      expect(neu.extras.paymentTerm).toMatchObject({ id: null, paymentTermDays: 21, skonto });
      expect(hinweise).toEqual([expect.stringMatching(/Lieferanschrift/), expect.stringMatching(/AGB\.pdf/)]);

      const eingabe = belege.recurringInputSchema.parse({ ...vorlage(), ...neu, mode: "entwurf", sendByMail: false });
      const { id: serie } = await belege.createRecurring(actor, eingabe, id);
      expect(await belege.listRecurringAttachments(serie)).toMatchObject([{ filename: "AGB.pdf", nextOnly: false }]);
      await belege.runDueRecurring("2026-10-10", kleinunternehmerStand);
      expect(await sql`select skonto from invoices where recurring_id = ${serie}`).toEqual([{ skonto }]);
    });

    it("lässt den Sicherheitseinbehalt an der Rechnung und sagt es: jede Rechnung der Vorlage ist ganz fällig", async () => {
      const id = await rechnung({ extras: { retentionPercent: 500, retentionDue: "2031-08-31" } });
      const { vorlage: neu, hinweise } = await belege.rechnungsTemplate(id, "2026-09-11");
      expect(hinweise[0]).toBe("Der Sicherheitseinbehalt gilt nur für diese Rechnung, die Vorlage kennt keinen.");
      const { id: serie } = await belege.createRecurring(actor, belege.recurringInputSchema.parse({ ...vorlage(), ...neu }), id);
      await lauf("2026-10-10");
      const [r] = await sql`select id, number from invoices where recurring_id = ${serie}`;
      expect(await sql`select 1 from openbuch_invoice_extras where id = ${r!.id} and retention_due is not null`).toEqual([]);
      expect(gesendet.at(-1)).toMatchObject({ text: expect.not.stringContaining("davon") });
      expect((await belege.listInvoices("2026-11-30", r!.id))[0]).toMatchObject({ raten: null, open: 59_500 });
    });

    it("rechnet Rabatte in den Einzelpreis und sagt es", async () => {
      const id = await rechnung({ discount: { kind: "prozent", value: 1000 }, lines: [{ ...POSITION, description: "Pflege", quantity: 2000 }] });
      const { vorlage: neu, hinweise } = await belege.rechnungsTemplate(id, "2026-09-11");
      expect(neu.lines).toMatchObject([{ description: "Pflege", quantity: 2000, unitPrice: 45_000 }]);
      expect(hinweise[0]).toContain("Rabatt");
    });

    it("erkennt einen Zeitraum ab dem Rechnungstag und liest auch einen Entwurf", async () => {
      const { id } = await belege.createDraft(actor, {
        ...{ contactId, paymentTermDays: 14, format: "zugferd", issueDate: "2026-09-10", serviceFrom: "2026-09-10", serviceTo: "2026-12-09", note: "" },
        lines: [{ ...POSITION, description: "Hosting" }],
      });
      expect(await belege.rechnungsTemplate(id, "2026-09-11")).toMatchObject({
        number: null,
        vorlage: { recurrence: "P3M", servicePeriod: "ab-termin", nextDate: "2026-12-10" },
      });
    });

    it("lehnt Storno, Abschlag und Rechnungen ohne eigenen Kontakt ab", async () => {
      const id = await rechnung();
      const storno = await belege.cancelInvoice(actor, id, "2026-09-11");
      await expect(belege.rechnungsTemplate(storno.id, "2026-09-11")).rejects.toThrow("Stornorechnung");
      const ohne = await belege.createDraft(actor, {
        ...{ contactId: null, paymentTermDays: 14, format: "zugferd", issueDate: "2026-09-10", serviceFrom: null, serviceTo: null, note: "" },
        lines: [POSITION],
      });
      await expect(belege.rechnungsTemplate(ohne.id, "2026-09-11")).rejects.toThrow("eigenem Kontakt");
    });
  });

  describe("Suche", () => {
    it("findet Vorlagen über Name, Kunde, Texte, E-Mail, Intervall und Betrag", async () => {
      const wartung = await anlegen({
        intro: "Einleitung Alpha",
        mail: { art: "text", subject: "Betreff Omega", body: "Inhalt der Nachricht" },
        lines: [{ ...POSITION, detail: "Serverpflege im Rechenzentrum" }],
      });
      const hosting = await anlegen({
        ...{ name: "Hosting", contactId: await kontakt("Müller GmbH", "post@mueller.example"), recurrence: "P3M", note: "Fuß Beta" },
        ...{
          mail: { art: "vorlage", id: await benannteVorlage("Gruß aus der Technik") },
          lines: [{ ...POSITION, description: "Webspace", unitPrice: 12_345 }],
        },
      });
      const faelle: [string, string[]][] = [
        ["nordwerk", [wartung]],
        ["muller", [hosting]],
        ["post@mueller", [hosting]],
        ["alpha", [wartung]],
        ["beta", [hosting]],
        ["rechenzentrum", [wartung]],
        ["webspace", [hosting]],
        ["omega", [wartung]],
        ["nachricht", [wartung]],
        ["technik", [hosting]],
        ["vierteljährlich", [hosting]],
        ["monatlich", [wartung]],
        ["123,45", [hosting]],
        ["595,00", [wartung]],
        ["500", [wartung]],
        ["gibt es nicht", []],
        ["  ", []],
      ];
      for (const [suche, erwartet] of faelle) expect([suche, await belege.passendeVorlagen(suche)]).toEqual([suche, erwartet]);
      const treffer = await belege.searchRechnungen("rechenzentrum", ["recurringInvoices"], { includeDrafts: true });
      expect(treffer).toMatchObject({ recurringInvoices: { hits: [{ id: wartung }] } });
    });
  });
});
