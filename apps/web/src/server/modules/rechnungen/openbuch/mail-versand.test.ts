import { datumDeutsch } from "@haben/core";
import { buildRechtstextPdf } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { today } from "../../../today.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { pdfText } from "../test-pdf-text.ts";

type Gesendet = { to: string; subject: string; text: string; attachments?: { filename: string; content: Buffer; contentType: string }[] };

const actor = "test-user";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const pdf = async (titel: string) =>
  Buffer.from(await buildRechtstextPdf({ titel, firma: "Testfirma", fassung: "Fassung 1", text: `Inhalt von ${titel}.`, tag: "2026-09-01" }));

describe.skipIf(!testDatabaseUrl)("E-Mails mit Vorlagen und Dateien (Postgres)", () => {
  let belege: typeof import("../index.ts");
  let rechnungsMail: typeof import("../invoice-mail.ts");
  let belegMail: typeof import("./beleg-mail.ts");
  let angebot: typeof import("./versand-angebot.ts");
  let dateien: typeof import("../../mail/openbuch/dateien.ts");
  let mail: typeof import("../../mail/index.ts");
  let stamm: typeof import("../../stammdaten/index.ts");
  let lauf: typeof import("../scheduled-mail-run.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const gesendet: Gesendet[] = [];
  let postfachVoll = false;

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    belege = await import("../index.ts");
    rechnungsMail = await import("../invoice-mail.ts");
    belegMail = await import("./beleg-mail.ts");
    angebot = await import("./versand-angebot.ts");
    dateien = await import("../../mail/openbuch/dateien.ts");
    mail = await import("../../mail/index.ts");
    stamm = await import("../../stammdaten/index.ts");
    lauf = await import("../scheduled-mail-run.ts");
    const { setMailTransportForTests } = await import("../../mail/mail.ts");
    setMailTransportForTests(() => {
      return {
        sendMail: async (message) => {
          if (postfachVoll) throw new Error("Postfach voll");
          gesendet.push(message as Gesendet);
        },
      };
    });
  }, 120_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    gesendet.length = 0;
    postfachVoll = false;
    await leeren(
      sql,
    )`truncate openbuch_mail_content_files, openbuch_mail_contents, openbuch_mail_files, scheduled_mails, mail_log, mail_settings, contact_files,
      delivery_notes, delivery_note_drafts, order_confirmations, quote_lines, quotes, invoice_lines, invoices, contact_versions, contacts, company,
      quote_number_counters, invoice_number_counters, order_confirmation_number_counters, delivery_note_number_counters cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    const { saveMailSettings } = await import("../../mail/mail.ts");
    await saveMailSettings(actor, {
      ...{ host: "smtp.example.com", port: 465, secure: true, username: "max", password: "geheim" },
      ...{ fromAddress: "max@testfirma.example", reminderTo: "max@testfirma.example", remindersEnabled: false, reminderDays: [] },
    });
    contactId = await kontakt("Erika Muster");
  });

  const kontakt = async (name: string) =>
    (
      await stamm.createContact(actor, {
        kundennummer: "",
        name,
        ...{ strasse: "Hafenstraße 5", plz: "20457", ort: "Hamburg", land: "DE" },
        email: "kunde@nordwerk.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  const POSITION = { description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 } as const;
  const KOPF = { issueDate: "2026-09-01", serviceFrom: null, serviceTo: null, note: "", lines: [POSITION] };
  const rechnungsentwurf = async () => (await belege.createDraft(actor, { ...KOPF, contactId, paymentTermDays: 14, format: "xrechnung-cii" })).id;
  const rechnung = async () => (await belege.finalizeInvoice(actor, await rechnungsentwurf(), kleinunternehmerStand)).id;
  const angebotsentwurf = async () => (await belege.createQuoteDraft(actor, { ...KOPF, contactId, validUntil: "2099-12-31" })).id;
  const festesAngebot = async () => (await belege.finalizeQuote(actor, await angebotsentwurf())).id;
  const bestaetigung = async () => {
    const eingabe = belege.directConfirmationSchema.parse({ contactId, issueDate: "2026-09-02", lines: [POSITION] });
    return (await belege.createOrderConfirmation(actor, eingabe, "2026-09-02", { id: crypto.randomUUID() })).confirmation.id;
  };
  const lieferschein = async () => {
    const { id } = await belege.createDeliveryNoteDraft(actor, await bestaetigung(), "2026-09-03");
    await belege.finalizeDeliveryNote(actor, id);
    return id;
  };
  const anhaenge = () => gesendet.at(-1)!.attachments!.map((a) => a.filename);
  const RECHNUNG = { kind: "rechnung", language: "de", templateId: null } as const;
  const text = { to: "kunde@nordwerk.example", subject: "Betreff", body: "Text" };

  it("sendet Auftragsbestätigung und Lieferschein mit eigener Vorlage und hält Text und PDF am Beleg fest", async () => {
    const ab = await bestaetigung();
    const quelle = { kind: "auftragsbestaetigung" as const, id: ab };
    const entwurf = await belege.bestaetigungMailDraft(quelle);
    expect(entwurf).toMatchObject({ to: "kunde@nordwerk.example", subject: "Auftragsbestätigung AB-2026-001 von Testfirma", configured: true });
    expect(entwurf.body.replaceAll("\u00a0", " ")).toContain("Auftragsbestätigung AB-2026-001 vom 02.09.2026 über 1.190,00 €");
    expect(await belege.sendBestaetigungMail(actor, quelle, entwurf)).toMatchObject({ ok: true });
    expect(anhaenge()).toEqual(["Auftragsbestaetigung-AB-2026-001-Testfirma.pdf"]);

    const ls = await lieferschein();
    const zweiter = await belegMail.belegMailDraft("lieferschein", ls);
    expect(zweiter.body).toContain("Lieferschein LS-2026-001 zur Lieferung oder Leistung vom 03.09.2026");
    await belegMail.sendBelegMail(actor, "lieferschein", ls, zweiter);

    const [zeile] = await belege.mailsForBeleg("lieferschein", ls);
    expect(zeile).toMatchObject({ kind: "lieferschein", ok: true, inhalt: true });
    const gespeichert = (await mail.gesendeteMail(zeile!.id))!;
    expect(gespeichert.body).toContain("LS-2026-001");
    expect(gespeichert.dateien).toMatchObject([{ position: 1, filename: "Lieferschein-LS-2026-001-Testfirma.pdf" }]);
    expect((await (await mail.loadGesendeteDatei(zeile!.id, 1))!.laden()).equals(gesendet.at(-1)!.attachments![0]!.content)).toBe(true);
    expect(await belege.mailsForConfirmation(ab)).toMatchObject([{ kind: "auftragsbestaetigung", ok: true, inhalt: true }]);

    await belege.cancelDeliveryNote(actor, ls, "2026-09-04");
    await expect(belegMail.sendBelegMail(actor, "lieferschein", ls, text)).rejects.toThrow("storniert");
  });

  it("sendet die Auftragsbestätigung mit Kundenlink und gewählten Dateien, die auf Abruf ohne Link", async () => {
    const { savePortalSettings } = await import("../../kundenlinks/index.ts");
    const portal = { baseUrl: "https://kunden.example", linkInMails: true, validDays: 90, imprintUrl: "", privacyUrl: "" };
    await savePortalSettings(actor, { ...portal, active: true });
    try {
      const agb = await dateien.addMailFile(
        actor,
        { bytes: await pdf("AGB"), filename: "AGB.pdf" },
        { kind: "auftragsbestaetigung", language: "de", templateId: null },
      );
      const quelle = { kind: "auftragsbestaetigung" as const, id: await bestaetigung() };
      const entwurf = await belege.bestaetigungMailDraft(quelle);
      expect(entwurf.body).toContain("{kundenlink}");
      expect((await angebot.versandDateienFuer("auftragsbestaetigung", quelle.id, true)).vorlagen).toMatchObject([{ id: agb.id, filename: "AGB.pdf" }]);
      await belege.sendBestaetigungMail(actor, quelle, entwurf);
      expect(gesendet[0]!.text).toContain("https://kunden.example/k/");
      expect(anhaenge()).toEqual(["Auftragsbestaetigung-AB-2026-001-Testfirma.pdf", "AGB.pdf"]);

      const aufAbruf = { kind: "abrufbestaetigung" as const, id: await festesAngebot() };
      await belege.setQuoteDecision(actor, aufAbruf.id, "angenommen");
      const { saveMailTemplates } = await import("../../mail/index.ts");
      const templates = { "auftragsbestaetigung:de": { subject: "", body: "{anrede}\n\n{kundenlink}\n\n{art} {nummer}" } };
      await saveMailTemplates(actor, { templates, namedTemplates: [] });
      const zweiter = await belege.bestaetigungMailDraft(aufAbruf);
      expect(zweiter.body).not.toContain("kundenlink");
      await belege.sendBestaetigungMail(actor, aufAbruf, { ...zweiter, dateien: [] });
      expect(gesendet[1]!.text).toContain("Auftragsbestätigung AN-2026-001");
      expect(gesendet[1]!.text).not.toContain("/k/");
      expect(anhaenge()).toHaveLength(1);
      // Der Vertrieb sieht das Angebot, aber keine Auftragsbestätigung
      const [mailAmAngebot] = await belege.mailsForQuote(aufAbruf.id);
      expect(await mail.gesendeteMail(mailAmAngebot!.id)).toMatchObject({ angebot: false });
    } finally {
      await savePortalSettings(actor, { ...portal, active: false });
    }
  });

  it("zeigt an der Auftragsbestätigung auch, was vor Haben #4386 hinausging", async () => {
    const ab = await bestaetigung();
    const sha = "a".repeat(64);
    await sql`with m as (insert into mail_log (kind, recipient, subject, ok) values ('bestaetigung', 'kunde@nordwerk.example', 'Alt', true) returning id)
      insert into openbuch_mail_contents (id, body_sha256, order_confirmation_id) select id, ${sha}, ${ab} from m`;
    expect(await belege.mailsForConfirmation(ab)).toMatchObject([{ kind: "bestaetigung", subject: "Alt", ok: true, inhalt: true }]);
    expect(await belege.confirmationsSentByMail([ab, await bestaetigung()])).toEqual(new Set([ab]));
  });

  it("sendet einen Rechnungsentwurf mit „ENTWURF“ und ohne XML; er bleibt Entwurf und lässt sich danach löschen", async () => {
    const id = await rechnungsentwurf();
    const vorschlag = await belegMail.belegMailDraft("rechnungsentwurf", id);
    expect(vorschlag.subject).toBe("Entwurf zur Durchsicht: Rechnung von Testfirma");
    await belegMail.sendBelegMail(actor, "rechnungsentwurf", id, vorschlag);
    expect(gesendet[0]!.attachments).toHaveLength(1);
    expect(gesendet[0]!.attachments![0]!.contentType).toBe("application/pdf");
    expect(pdfText(gesendet[0]!.attachments![0]!.content)).toContain("ENTWURF");
    expect((await belege.getInvoice(id))!.invoice.status).toBe("draft");
    expect(await belege.mailsForInvoice(id)).toMatchObject([{ kind: "entwurf", ok: true }]);

    // Festgeschrieben steht der Entwurfsversand weiter am Beleg, gilt aber nicht als Versand der Rechnung
    await belege.finalizeInvoice(actor, id, kleinunternehmerStand);
    expect(await belege.mailsForInvoice(id)).toMatchObject([{ kind: "entwurf" }]);
    expect(await belege.invoicesSentByMail()).toEqual(new Set());
    await expect(belegMail.sendBelegMail(actor, "rechnungsentwurf", id, vorschlag)).rejects.toThrow("Lade die Seite neu");

    const quote = await angebotsentwurf();
    await belegMail.sendBelegMail(actor, "angebotsentwurf", quote, await belegMail.belegMailDraft("angebotsentwurf", quote));
    expect(await belege.mailsForQuote(quote)).toMatchObject([{ kind: "entwurf" }]);
    await belege.deleteQuoteDraft(actor, quote);
    expect(await sql`select count(*)::int as n from openbuch_mail_contents`).toEqual([{ n: 2 }]);
  });

  it("nennt im Text zum Entwurf das Datum, das auch im PDF steht, wenn das Festschreiben es setzt (#4545)", async () => {
    await mail.saveMailTemplates(actor, { templates: { "entwurf:de": { subject: "Entwurf", body: "Entwurf vom {datum}" } }, namedTemplates: [] } as never);
    const eingabe = { ...KOPF, contactId, paymentTermDays: 14, format: "xrechnung-cii" } as const;
    const text = async (dateOnFinalize: boolean) =>
      (await belegMail.belegMailDraft("rechnungsentwurf", (await belege.createDraft(actor, { ...eingabe, dateOnFinalize })).id)).body;
    expect(await text(false)).toContain(datumDeutsch(KOPF.issueDate));
    expect(await text(true)).toContain(datumDeutsch(today()));
    await mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
  });

  it("schickt die Anhänge der Vorlage mit, abwählbar je E-Mail", async () => {
    const id = await rechnung();
    await dateien.addMailFile(actor, { bytes: await pdf("AGB"), filename: "AGB.pdf" }, RECHNUNG);
    await dateien.addMailFile(actor, { bytes: await pdf("Terms"), filename: "Terms.pdf" }, { ...RECHNUNG, language: "en" });
    await dateien.addMailFile(actor, { bytes: await pdf("Wartung"), filename: "Wartung.pdf" }, { ...RECHNUNG, templateId: "v1" });
    // Dieselbe Datei steht an einer Vorlage nur einmal
    await dateien.addMailFile(actor, { bytes: await pdf("AGB"), filename: "AGB.pdf" }, RECHNUNG);

    const wahl = await angebot.versandDateienFuer("rechnung", id, true);
    expect(wahl.vorlagen.map((d) => [d.filename, d.templateId])).toEqual([
      ["AGB.pdf", null],
      ["Wartung.pdf", "v1"],
    ]);
    await rechnungsMail.sendInvoiceMailWithTemplate(actor, id);
    expect(anhaenge()).toEqual(["Rechnung-2026-001-Testfirma.pdf", "Rechnung-2026-001-cii-Testfirma.xml", "AGB.pdf"]);
    await belege.sendInvoiceMail(actor, id, { ...text, dateien: [] });
    expect(anhaenge()).toHaveLength(2);
    await belege.sendInvoiceMail(actor, id, { ...text, dateien: [{ art: "datei", id: wahl.vorlagen[1]!.id }] });
    expect(anhaenge().at(-1)).toBe("Wartung.pdf");
    // Die E-Rechnung bleibt, wie sie versiegelt ist
    await expect(belege.sendInvoiceMail(actor, id, { ...text, anPdf: true })).rejects.toThrow("Nur an Angebote und Lieferscheine");
  });

  it("nimmt hochgeladene Dateien und Unterlagen des Kunden mit, fremde nicht", async () => {
    const id = await rechnung();
    const bild = await dateien.addMailFile(actor, { bytes: PNG, filename: "Skizze.png" }, null);
    await expect(dateien.addMailFile(actor, { bytes: Buffer.from("MZ"), filename: "x.exe" }, null)).rejects.toThrow(
      "Als Anhang sind PDF, JPEG und PNG erlaubt",
    );
    const angaben = { label: "Rahmenvertrag", date: "2026-01-01" };
    const eigene = await stamm.addContactFile(actor, contactId, angaben, { bytes: await pdf("Vertrag"), filename: "Vertrag.pdf" });
    const fremde = await stamm.addContactFile(actor, await kontakt("Andere GmbH"), angaben, { bytes: await pdf("Geheim"), filename: "Geheim.pdf" });

    const wahl = await angebot.versandDateienFuer("rechnung", id, true);
    expect(wahl.unterlagen).toMatchObject([{ id: eigene, label: "Rahmenvertrag", filename: "Vertrag.pdf" }]);
    expect((await angebot.versandDateienFuer("rechnung", id, false)).unterlagen).toEqual([]);

    const gewaehlt = [
      { art: "unterlage" as const, id: eigene },
      { art: "datei" as const, id: bild.id },
    ];
    await belege.sendInvoiceMail(actor, id, { ...text, dateien: gewaehlt });
    expect(anhaenge().slice(2)).toEqual(["Vertrag.pdf", "Skizze.png"]);
    await expect(belege.sendInvoiceMail(actor, id, { ...text, dateien: [{ art: "unterlage", id: fremde }] })).rejects.toThrow("gehört nicht zu diesem Kunden");

    // Was hinausging, bleibt auch, wenn die Unterlage gelöscht wird
    await stamm.deleteContactFile(actor, eigene);
    const [zeile] = await belege.mailsForInvoice(id);
    expect((await mail.loadGesendeteDatei(zeile!.id, 3))!.filename).toBe("Vertrag.pdf");
    // Woher jeder Anhang kam, entscheidet, wer ihn später sehen darf
    expect((await mail.gesendeteMail(zeile!.id))!.dateien.map((d) => [d.filename, d.herkunft]).slice(1)).toEqual([
      [expect.stringContaining(".xml"), "beleg"],
      ["Vertrag.pdf", "unterlage"],
      ["Skizze.png", "datei"],
    ]);
  });

  it("setzt Anhänge beim Angebot hinter das PDF, das gespeicherte bleibt gleich", async () => {
    const id = await festesAngebot();
    const agb = await dateien.addMailFile(actor, { bytes: await pdf("AGB"), filename: "AGB.pdf" }, null);
    const bild = await dateien.addMailFile(actor, { bytes: PNG, filename: "Skizze.png" }, null);
    const gewaehlt = [agb, bild].map((d) => ({ art: "datei" as const, id: d.id }));
    await belege.sendQuoteMail(actor, id, { ...text, dateien: gewaehlt });
    await belege.sendQuoteMail(actor, id, { ...text, dateien: gewaehlt, anPdf: true });
    expect(anhaenge()).toEqual(["Angebot-AN-2026-001-Testfirma.pdf"]);
    const [allein, zusammen] = gesendet.map((m) => pdfText(m.attachments![0]!.content));
    expect(allein).not.toContain("Inhalt von AGB.");
    expect(zusammen).toContain("Inhalt von AGB.");
  });

  it("hält bei einem gescheiterten Versand nur den Text fest", async () => {
    const id = await rechnung();
    postfachVoll = true;
    expect((await belege.sendInvoiceMail(actor, id, text)).ok).toBe(false);
    const [zeile] = await belege.mailsForInvoice(id);
    expect(await mail.gesendeteMail(zeile!.id)).toMatchObject({ body: "Text", dateien: [] });
  });

  it("schreibt keinen Kundenlink im Klartext mit", async () => {
    const id = await rechnung();
    const link = `https://portal.example/k/n${"a".repeat(43)}`;
    await belege.sendInvoiceMail(actor, id, { ...text, subject: `Rechnung ${link}`, body: `Hier: ${link}\nGruß` });
    const [zeile] = await belege.mailsForInvoice(id);
    expect(zeile!.subject).toBe("Rechnung https://portal.example/k/…");
    expect(gesendet[0]!.text).toContain(link);
    expect((await mail.gesendeteMail(zeile!.id))!.body).toBe("Hier: https://portal.example/k/…\nGruß");
  });

  it("sendet zum Termin die beim Planen gewählten Dateien und räumt sie vorher nicht weg", async () => {
    const id = await festesAngebot();
    const { id: datei } = await dateien.addMailFile(actor, { bytes: await pdf("Plan"), filename: "Plan.pdf" }, null);
    const { id: liegen } = await dateien.addMailFile(actor, { bytes: await pdf("Rest"), filename: "Rest.pdf" }, null);
    const jetzt = new Date("2026-09-10T08:00:00Z");
    await belege.planMail(
      actor,
      { kind: "angebot", id },
      { ...text, dateien: [{ art: "datei", id: datei }], anPdf: true },
      { date: "2026-09-11", hour: 9 },
      jetzt,
    );
    expect((await angebot.versandDateienFuer("angebot", id, true)).geplant).toMatchObject({ dateien: [{ filename: "Plan.pdf" }], anPdf: true });

    await sql`update openbuch_mail_files set created_at = now() - interval '8 days'`;
    await dateien.addMailFile(actor, { bytes: PNG, filename: "Neu.png" }, null);
    expect(await mail.loadMailFile(liegen)).toBeNull();
    expect(await mail.loadMailFile(datei)).not.toBeNull();

    await lauf.runDueScheduledMails(new Date("2026-09-11T08:00:00Z"));
    expect(anhaenge()).toEqual(["Angebot-AN-2026-001-Testfirma.pdf"]);
    expect(pdfText(gesendet[0]!.attachments![0]!.content)).toContain("Inhalt von Plan.");
  });

  const TERMIN = { date: "2026-09-11", hour: 9 };
  const VORHER = new Date("2026-09-10T08:00:00Z");
  const zumTermin = () => lauf.runDueScheduledMails(new Date("2026-09-11T08:00:00Z"));
  const vertrag = async (titel = "Vertrag") =>
    stamm.addContactFile(actor, contactId, { label: titel, date: "2026-01-01" }, { bytes: await pdf(titel), filename: `${titel}.pdf` });

  it("sendet zum Termin nicht ohne eine Unterlage, die inzwischen gelöscht ist, sondern nennt den Grund", async () => {
    const id = await rechnung();
    const unterlage = await vertrag();
    await belege.planMail(actor, { kind: "rechnung", id }, { ...text, dateien: [{ art: "unterlage", id: unterlage }] }, TERMIN, VORHER);
    await stamm.deleteContactFile(actor, unterlage);
    expect(await zumTermin()).toMatchObject({ sent: 0, errors: [expect.any(String)] });
    expect(gesendet).toHaveLength(0);
    const [{ status, note }] = (await sql`select status, note from scheduled_mails`) as unknown as [{ status: string; note: string }];
    expect(status).toBe("failed");
    expect(note).toMatch(/Unterlage gehört nicht zu diesem Kunden oder ist gelöscht/);
  });

  it("lässt die geplanten Dateien, wie sie sind, wenn das Formular die Liste nicht laden konnte", async () => {
    const id = await rechnung();
    const dateien = [{ art: "unterlage" as const, id: await vertrag() }];
    const ausFormular = async (mail: Parameters<typeof belege.sendInvoiceMail>[2], sieht: boolean) =>
      (await belege.dateienAusFormular({ kind: "rechnung", id, mail }, sieht)).mail;
    // Ohne geplanten Versand gelten die Anhänge der Vorlage
    expect(await ausFormular(text, true)).toEqual(text);
    await belege.planMail(actor, { kind: "rechnung", id }, { ...text, dateien }, TERMIN, VORHER);
    for (const sieht of [true, false]) expect(await ausFormular(text, sieht)).toMatchObject({ ...text, dateien });
    expect((await ausFormular({ ...text, dateien: [] }, true)).dateien).toEqual([]);
  });

  it("behält geplante Unterlagen, wenn jemand die E-Mail ändert, der sie nicht sieht, und nimmt von ihm keine neuen an", async () => {
    const id = await rechnung();
    const [geplant, andere] = [await vertrag(), await vertrag("Geheim")];
    const bild = await dateien.addMailFile(actor, { bytes: PNG, filename: "Skizze.png" }, null);
    await belege.planMail(actor, { kind: "rechnung", id }, { ...text, dateien: [{ art: "unterlage", id: geplant }] }, TERMIN, VORHER);
    expect((await angebot.versandDateienFuer("rechnung", id, false)).geplant).toMatchObject({ dateien: [{ filename: "Unterlage am Kontakt", fest: true }] });

    const eigene = { art: "datei" as const, id: bild.id };
    const ohneRecht = (gewaehlt: { art: "datei" | "unterlage"; id: string }[]) =>
      belege.dateienAusFormular({ kind: "rechnung", id, mail: { ...text, dateien: gewaehlt } }, false);
    const { mail: neu } = await ohneRecht([eigene]);
    expect(neu.dateien).toEqual([eigene, { art: "unterlage", id: geplant }]);
    expect((await ohneRecht([{ art: "unterlage", id: geplant }, eigene])).mail.dateien).toHaveLength(2);
    await expect(ohneRecht([{ art: "unterlage", id: andere }])).rejects.toThrow("Für Unterlagen am Kontakt fehlt deinem Zugang das Recht.");

    const [seen] = (await sql`select id, false as unresolved from scheduled_mails`) as unknown as [{ id: string; unresolved: boolean }];
    await belege.planMail(actor, { kind: "rechnung", id }, neu, { ...TERMIN, seen }, VORHER);
    await zumTermin();
    expect(anhaenge().slice(2)).toEqual(["Skizze.png", "Vertrag.pdf"]);
  });

  it("zählt den Beleg bei den 20 MB mit und sendet dann nichts", async () => {
    const id = await rechnung();
    const gross = Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024 - PNG.length)]);
    const { id: datei } = await dateien.addMailFile(actor, { bytes: gross, filename: "Gross.png" }, null);
    await expect(belege.sendInvoiceMail(actor, id, { ...text, dateien: [{ art: "datei", id: datei }] })).rejects.toThrow(
      "Die Anhänge sind zusammen größer als 20 MB.",
    );
    expect(gesendet).toHaveLength(0);
  });

  it("behält hochgeladene Dateien nach einem gescheiterten Versand für den nächsten Versuch", async () => {
    const id = await rechnung();
    const gewaehlt = [{ art: "datei" as const, id: (await dateien.addMailFile(actor, { bytes: PNG, filename: "Skizze.png" }, null)).id }];
    postfachVoll = true;
    expect((await belege.sendInvoiceMail(actor, id, { ...text, dateien: gewaehlt })).ok).toBe(false);
    postfachVoll = false;
    expect((await belege.sendInvoiceMail(actor, id, { ...text, dateien: gewaehlt })).ok).toBe(true);
    expect(anhaenge().at(-1)).toBe("Skizze.png");
  });

  it("bietet Word, Excel und PowerPoint nicht an und verschickt sie nicht", async () => {
    const id = await rechnung();
    const unterlage = await vertrag();
    await sql`update contact_files set filename = 'Vertrag.docx' where id = ${unterlage}`;
    expect((await angebot.versandDateienFuer("rechnung", id, true)).unterlagen).toEqual([]);
    await expect(belege.sendInvoiceMail(actor, id, { ...text, dateien: [{ art: "unterlage", id: unterlage }] })).rejects.toThrow(
      "gehört nicht zu diesem Kunden",
    );
  });

  it("sendet zum Termin auch einen Anhang der Vorlage, den dort inzwischen jemand ersetzt hat", async () => {
    const id = await rechnung();
    const { id: agb } = await dateien.addMailFile(actor, { bytes: await pdf("AGB alt"), filename: "AGB.pdf" }, RECHNUNG);
    const { id: weg } = await dateien.addMailFile(actor, { bytes: await pdf("Preisliste"), filename: "Preise.pdf" }, RECHNUNG);
    const jetzt = new Date("2026-09-10T08:00:00Z");
    await belege.planMail(actor, { kind: "rechnung", id }, { ...text, dateien: [{ art: "datei", id: agb }] }, { date: "2026-09-11", hour: 9 }, jetzt);
    await dateien.removeVorlagenDatei(actor, agb);
    await dateien.removeVorlagenDatei(actor, weg);
    await dateien.addMailFile(actor, { bytes: await pdf("AGB neu"), filename: "AGB.pdf" }, RECHNUNG);
    expect((await dateien.vorlagenDateien()).map((d) => d.filename)).toEqual(["AGB.pdf"]);
    expect(await mail.loadMailFile(weg)).toBeNull();
    await lauf.runDueScheduledMails(new Date("2026-09-11T08:00:00Z"));
    expect(gesendet).toHaveLength(1);
    expect(pdfText(gesendet[0]!.attachments!.at(-1)!.content)).toContain("Inhalt von AGB alt.");
  });

  it("übernimmt einen Text als neue, vorhandene oder Standardvorlage; mit der Vorlage gehen ihre Anhänge", async () => {
    const vorlage = { kind: "rechnung", language: "de", subject: "{art} {nummer}", body: "{anrede},\nWartung" } as const;
    await mail.vorlageUebernehmen(actor, { ...vorlage, ziel: { art: "neu", name: "Wartung" } });
    await mail.vorlageUebernehmen(actor, { ...vorlage, body: "Standardtext", ziel: { art: "standard" } });
    await expect(mail.vorlageUebernehmen(actor, { ...vorlage, ziel: { art: "neu", name: "wartung" } })).rejects.toThrow("gibt es für diese Belege schon");
    const { namedTemplates } = (await mail.loadMailSettings())!;
    const [benannt] = namedTemplates;
    await mail.vorlageUebernehmen(actor, { ...vorlage, body: "Neu", ziel: { art: "vorhanden", id: benannt!.id } });
    const id = await rechnung();
    const { templates } = await belege.invoiceMailDraft(id);
    expect(templates.map((t) => [t.name, t.body])).toEqual([
      ["Standard", "Standardtext"],
      ["Wartung", "Neu"],
    ]);
    expect(templates[1]!.aus).toMatchObject({ kind: "rechnung", language: "de", subject: "{art} {nummer}", werte: { nummer: "2026-001" } });

    await dateien.addMailFile(actor, { bytes: await pdf("Wartung"), filename: "Wartung.pdf" }, { ...RECHNUNG, templateId: benannt!.id });
    await dateien.addMailFile(actor, { bytes: await pdf("AGB"), filename: "AGB.pdf" }, RECHNUNG);
    await mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
    expect((await mail.vorlagenDateien()).map((d) => d.filename)).toEqual(["AGB.pdf"]);
  });

  it("zeigt die Vorschau einer Vorlage mit Anrede und Namen des gewählten Kunden", async () => {
    await sql`update contacts set anrede = 'Liebe Frau Muster' where id = ${contactId}`;
    const eingabe = { kind: "mahnung-2", language: "de", subject: "{stufe} {nummer}", body: "{anrede}, {kunde}: {betrag}, {firma} {unbekannt}" } as const;
    const vorschau = await belege.mailVorschau({ ...eingabe, contactId }, "Max");
    expect(vorschau.subject).toMatch(/^1\. Mahnung \d{4}-042$/);
    expect(vorschau.body.replaceAll("\u00a0", " ")).toBe("Liebe Frau Muster, Erika Muster: 1.190,00 €, Testfirma {unbekannt}");
    expect((await belege.mailVorschau({ ...eingabe, contactId: null }, "")).body).toMatch(/^Guten Tag, Muster GmbH/);
    const bestaetigung = {
      kind: "auftragsbestaetigung",
      language: "de",
      subject: "{art}",
      body: "zu {angebotsnummer} vom {angebotsdatum}",
      contactId,
    } as const;
    const { subject, body } = await belege.mailVorschau(bestaetigung, "Max");
    expect([subject, body]).toEqual(["Auftragsbestätigung", expect.stringMatching(/^zu \d{4}-017 vom \d{2}\.\d{2}\.\d{4}$/)]);
  });
});
