import { buildEInvoice } from "@haben/dokumente";
import { sampleDocument } from "@haben/dokumente/samples";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { sammelkontaktStand } from "../rechnungen/test-sammelkontakt-stand.ts";

/* Nennt ein Beleg aus OpenBuch den Empfänger hinter dem Sammelkontakt (#4486), gehören auch Kundenlink und Entwurf zur Durchsicht zu ihm */
describe.skipIf(!testDatabaseUrl)("Empfänger hinter einem Sammelkontakt: Kundenlink und eigener Empfänger (Postgres)", () => {
  let sql: postgres.Sql;
  let db: typeof import("../../db/index.ts").db;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let links: typeof import("../kundenlinks/index.ts");
  let portal: typeof import("./beleg.ts");
  let originalId = "";
  let contactId = "";
  const actor = "test-user";
  const today = "2026-10-20";
  const erika = { name: "Erika Muster", strasse: "Gartenweg 5", plz: "80331", ort: "München", land: "DE", email: "erika.muster@example.com" };
  const leistung = { description: "Poster", quantity: 1000, unit: "Stk." as const, unitPrice: 10_000, taxRate: 1900 as const };

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ db } = await import("../../db/index.ts"));
    rechnungen = await import("../rechnungen/index.ts");
    links = await import("../kundenlinks/index.ts");
    portal = await import("./beleg.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    contactId = await sammelkontaktStand(sql, actor, { kontenrahmen: "SKR03", versteuerung: "soll", email: "shop@example.com" });
    const foreign = await import("../rechnungen/fremdrechnung.ts");
    const doc = { ...sampleDocument({ number: "WS-2001", lines: [leistung], buyer: erika }), issueDate: "2026-10-02", dueDate: "2026-10-16" };
    const { xml } = await buildEInvoice({ ...doc, format: "xrechnung-cii", buyer: { ...erika, leitwegId: "991-12345-67" } });
    const datei = { bytes: new TextEncoder().encode(xml), filename: "WS-2001.xml", mimeType: "application/xml" };
    const vorschlag = await foreign.foreignInvoiceProposal(datei);
    originalId = (await foreign.adoptForeignInvoiceFile(actor, { ...vorschlag, contactId }, datei, kleinunternehmerStand)).id;
  }, 60_000);

  async function ersatz(empfaenger?: Omit<typeof erika, "land"> & { land: string }) {
    const [original] = await sql`select service_from, service_to from invoices where id = ${originalId}`;
    const entwurf = await rechnungen.createDraft(
      actor,
      rechnungen.draftSchema.parse({
        ...{ contactId, issueDate: today, serviceFrom: original!.service_from ?? today, serviceTo: original!.service_to ?? today },
        ...{ paymentTermDays: 14, format: "zugferd", note: "", lines: [leistung], replacesInvoiceId: originalId },
        ...(empfaenger ? { empfaenger } : {}),
      }),
    );
    return entwurf.id;
  }

  it("Kundenlink zur Ersatzrechnung: Postleitzahl, Einmalcode und Name gehören zum Empfänger", async () => {
    await rechnungen.cancelInvoice(actor, originalId, today);
    const id = await ersatz();
    await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
    const fakten = (await links.belegFakten({ kind: "rechnung", id }, db))!;
    expect(fakten.buyer).toMatchObject({ name: erika.name, plz: erika.plz });
    expect(await links.codeAdressen(fakten, db)).toEqual([erika.email]);
    expect((await portal.ladeBeleg({ kind: "rechnung", id }))!.ansicht.kunde).toBe(erika.name);
  }, 60_000);

  it("Kundenlink zur übernommenen Rechnung bleibt beim Sammelkontakt, wie ihre E-Mail", async () => {
    const fakten = (await links.belegFakten({ kind: "rechnung", id: originalId }, db))!;
    expect(fakten.buyer).toMatchObject({ name: "Webshop-Kunden", plz: "93047" });
    expect(await links.codeAdressen(fakten, db)).toEqual(["shop@example.com"]);
  }, 60_000);

  it("schickt keinen Einmalcode an eine Liste von Adressen vom Beleg", async () => {
    const buyer = { ...erika, empfaenger: { ...erika, email: "erika.muster@example.com, fremd@example.com" } };
    expect(await links.codeAdressen({ buyer, contactId }, db)).toEqual([]);
  });

  it("ein am Entwurf eingetragener Empfänger gilt vor dem der ersetzten Rechnung", async () => {
    await rechnungen.cancelInvoice(actor, originalId, today);
    const max = { name: "Max Neu", strasse: "Ringstraße 1", plz: "10115", ort: "Berlin", land: "DE", email: "max.neu@example.com" };
    const id = await ersatz(max);
    const [entwurf] = await sql`select 1 from invoices where id = ${id} and status = 'draft'`;
    expect(entwurf).toBeDefined();
    const { nachfolgeKaeufer } = await import("../rechnungen/beleg-kaeufer.ts");
    const { invoice } = (await rechnungen.getInvoice(id))!;
    expect(await nachfolgeKaeufer(invoice)).toEqual({ kaeufer: null, fehlt: false });
    await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
    const [zeile] = await sql`select buyer, xml from invoices where id = ${id}`;
    expect(zeile!.buyer).toMatchObject({ name: max.name, plz: max.plz });
    expect(zeile!.buyer.empfaenger).toBeUndefined();
    expect(zeile!.xml).not.toContain(erika.strasse);
  }, 60_000);

  it("Entwurf der Ersatzrechnung zur Durchsicht geht an den Empfänger, nicht an den Sammelkontakt", async () => {
    await rechnungen.cancelInvoice(actor, originalId, today);
    const entwurf = await rechnungen.belegMailDraft("rechnungsentwurf", await ersatz());
    expect(entwurf).toMatchObject({ to: erika.email, empfaengerQuelle: "vom Beleg" });
  }, 60_000);
});
