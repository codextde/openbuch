import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";

const HEUTE = vi.hoisted(() => ({ tag: "2026-09-01" }));
vi.mock("../../../today.ts", async (importOriginal) => ({ ...(await importOriginal<object>()), today: () => HEUTE.tag }));

/** Freistellungsbescheinigung (§ 48b EStG): Die Rechnung nennt die vom Rechnungstag und trägt sie als Anhang */
describe.skipIf(!testDatabaseUrl)("Freistellungsbescheinigung für Bauleistungen (Postgres)", () => {
  let sql: postgres.Sql;
  let rechnungen: typeof import("../index.ts");
  let stammdaten: typeof import("../../stammdaten/index.ts");
  let finanzamt: typeof import("../../finanzamt/index.ts");
  let kunde: string;
  const actor = "freistellung";

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("../index.ts");
    stammdaten = await import("../../stammdaten/index.ts");
    finanzamt = await import("../../finanzamt/index.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    HEUTE.tag = "2026-09-01";
    await leeren(sql)`truncate openbuch_exemption_certificates, audit_log, invoices, invoice_number_counters, contacts, journal_entries, company cascade`;
    await sql`insert into company (id,name,rechtsform,strasse,plz,ort,email,telefon,steuernummer,bundesland,iban,ust_id,kontenrahmen,versteuerung)
      values (1,'Trockenbau GmbH','gmbh','Musterstraße 1','93047','Regensburg','rechnung@example.com','0941 1','198/113/10010','BY',
      'DE89370400440532013000','DE123456788','SKR03','soll')`;
    const adresse = { strasse: "Baustraße 1", plz: "20095", ort: "Hamburg", land: "DE", email: "rechnung@example.org" };
    const ohne = { kundennummer: "", iban: "", leitwegId: "", defaultFormat: null };
    kunde = (await stammdaten.createContact(actor, { ...ohne, ...adresse, name: "Hochbau Nord GmbH", ustId: "DE136695976" })).id;
  }, 30_000);

  const pdf = (inhalt: string) => ({ bytes: new TextEncoder().encode(`%PDF-1.4\n% ${inhalt} ${crypto.randomUUID()}\n%%EOF`), filename: `${inhalt}.pdf` });
  const hinterlegen = (number: string, validFrom: string, validTo: string, preselect = true) =>
    stammdaten.speichereFreistellung(actor, { number, taxOffice: "Finanzamt Regensburg", validFrom, validTo, preselect }, pdf(number));
  const entwurf = (issueDate = "2026-09-01", extras?: { exemptionNote: boolean }, attachmentsInEInvoice = false) =>
    rechnungen.createDraft(actor, {
      contactId: kunde,
      issueDate,
      serviceFrom: issueDate,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "Danke für den Auftrag.",
      lines: [{ description: "Trockenbauarbeiten", quantity: 1000, unit: "Psch.", unitPrice: 10_000_00, taxRate: 1900 }],
      attachmentsInEInvoice,
      ...(extras ? { extras } : {}),
    });
  const fest = (id: string) => rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
  const anhaenge = async (id: string) => (await rechnungen.listInvoiceAttachments(id)).map((a) => a.filename);

  it("vorausgewählt nennt jede neue Rechnung die heute gültige und bekommt sie als Anhang", async () => {
    await hinterlegen("123/2026", "2026-01-01", "2028-12-31");
    const rechnung = await fest((await entwurf()).id);
    expect(rechnung.note).toBe(
      "Danke für den Auftrag.\n\nFreistellungsbescheinigung nach § 48b EStG liegt bei: Nummer 123/2026, ausgestellt vom Finanzamt Regensburg, " +
        "gültig vom 01.01.2026 bis zum 31.12.2028. Ein Steuerabzug bei Bauleistungen entfällt.",
    );
    expect(rechnung.xml).toContain("Nummer 123/2026");
    expect(await anhaenge(rechnung.id)).toEqual(["2026.pdf"]);
  });

  it("ohne Vorauswahl oder abgewählt steht nichts auf der Rechnung", async () => {
    await hinterlegen("A1", "2026-01-01", "2028-12-31", false);
    const ohne = await fest((await entwurf()).id);
    expect(ohne.note).toBe("Danke für den Auftrag.");
    await sql`update openbuch_exemption_certificates set preselect = true`;
    const abgewaehlt = await fest((await entwurf("2026-09-01", { exemptionNote: false })).id);
    expect([abgewaehlt.note, await anhaenge(abgewaehlt.id)]).toEqual(["Danke für den Auftrag.", []]);
  });

  it("gilt am Rechnungstag keine, sagt das Festschreiben, was zu tun ist", async () => {
    await hinterlegen("A1", "2024-01-01", "2026-06-30");
    const { id } = await entwurf("2026-09-01", { exemptionNote: true });
    await expect(fest(id)).rejects.toThrow("Am 01.09.2026 gilt keine Freistellungsbescheinigung");
    await hinterlegen("A2", "2026-07-01", "2029-06-30");
    expect((await fest(id)).note).toContain("Nummer A2");
  });

  it("wechselt sie bis zur Fälligkeit, liegen beide bei: Gelten muss sie bei der Zahlung", async () => {
    await hinterlegen("A1", "2024-01-01", "2026-09-10");
    const vorher = await fest((await entwurf()).id);
    expect(await anhaenge(vorher.id)).toEqual(["A1.pdf"]);
    await hinterlegen("A2", "2026-09-11", "2029-09-10");
    const rechnung = await fest((await entwurf("2026-09-01", undefined, true)).id);
    expect(rechnung.dueDate).toBe("2026-09-15");
    expect(await anhaenge(rechnung.id)).toEqual(["A1.pdf", "A2.pdf"]);
    expect(rechnung.note).toContain(
      "Freistellungsbescheinigungen nach § 48b EStG liegen bei: Nummer A1, ausgestellt vom Finanzamt Regensburg, gültig vom 01.01.2024 bis zum 10.09.2026; Nummer A2,",
    );
    expect([...rechnung.xml!.matchAll(/filename="(A\d\.pdf)"/g)].map((m) => m[1])).toEqual(["A1.pdf", "A2.pdf"]);
  });

  it("eine Kopie ohne Haken trägt keine Bescheinigung, auch nicht die des Originals", async () => {
    await hinterlegen("A1", "2024-01-01", "2026-12-31");
    const original = await fest((await entwurf()).id);
    expect(await anhaenge(original.id)).toEqual(["A1.pdf"]);
    const kopie = await rechnungen.copyInvoice(actor, original.id, "2026-09-02");
    expect(await anhaenge(kopie.id)).toEqual([]);
    await sql`update openbuch_invoice_extras set exemption_note = false where id = ${kopie.id}`;
    const neu = await fest(kopie.id);
    expect([neu.note, await anhaenge(neu.id)]).toEqual(["Danke für den Auftrag.", []]);
  });

  it("eine Kopie nach dem Wechsel trägt die neue Bescheinigung, nicht beide", async () => {
    await hinterlegen("A1", "2024-01-01", "2026-12-31");
    const alt = await fest((await entwurf()).id);
    await hinterlegen("A2", "2027-01-01", "2029-12-31");
    HEUTE.tag = "2027-02-01";
    const kopie = await rechnungen.copyInvoice(actor, alt.id, "2027-02-01");
    const neu = await fest(kopie.id);
    expect(neu.note).toContain("Nummer A2");
    expect(neu.note).not.toContain("Nummer A1");
    expect(await anhaenge(neu.id)).toEqual(["A2.pdf"]);
    // Die alte Rechnung behält ihre
    expect(await anhaenge(alt.id)).toEqual(["A1.pdf"]);
  });

  it("mit „Anhänge in die E-Rechnung“ steht die Bescheinigung vom Rechnungstag im XML, die alte einer Kopie nicht", async () => {
    await hinterlegen("A1", "2024-01-01", "2026-12-31");
    const alt = await fest((await entwurf("2026-09-01", undefined, true)).id);
    expect(alt.xml).toMatch(/mimeCode="application\/pdf" filename="A1\.pdf"/);
    await hinterlegen("A2", "2027-01-01", "2029-12-31");
    HEUTE.tag = "2027-02-01";
    const kopie = await rechnungen.copyInvoice(actor, alt.id, "2027-02-01");
    await sql`update invoices set attachments_in_einvoice = true where id = ${kopie.id}`;
    const neu = await fest(kopie.id);
    expect(neu.xml).toContain('filename="A2.pdf"');
    expect(neu.xml).not.toContain('filename="A1.pdf"');
  });

  it("die Frist erinnert an den Ablauf, bis sich eine neue anschließt", async () => {
    const { id } = await hinterlegen("A1", "2024-01-01", "2026-12-31");
    const fristen = async () => (await finanzamt.listFristen("2026-11-01")).filter((f) => f.art === "freistellung");
    expect(await fristen()).toMatchObject([{ datum: "2026-12-31", status: "offen" }]);
    await hinterlegen("A2", "2027-01-01", "2029-12-31");
    expect(await fristen()).toEqual([]);
    await stammdaten.loescheFreistellung(actor, id);
    expect((await stammdaten.listFreistellungen()).map((f) => f.number)).toEqual(["A2"]);
  });

  it("nimmt nur PDF und ein Ende nach dem Beginn", async () => {
    await expect(hinterlegen("A1", "2026-01-01", "2025-01-01")).rejects.toThrow();
    const angaben = { number: "A1", taxOffice: "Finanzamt", validFrom: "2026-01-01", validTo: "2026-12-31", preselect: true };
    await expect(stammdaten.speichereFreistellung(actor, angaben, { bytes: new TextEncoder().encode("Text"), filename: "a.pdf" })).rejects.toThrow(
      "nur PDF-Dateien",
    );
  });
});
