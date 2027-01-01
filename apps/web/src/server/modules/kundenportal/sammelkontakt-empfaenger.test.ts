import { buildEInvoice } from "@haben/dokumente";
import { sampleDocument } from "@haben/dokumente/samples";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { empfaengerAusXml } from "../rechnungen/sammelkontakt-empfaenger.ts";
import { sammelkontaktStand } from "../rechnungen/test-sammelkontakt-stand.ts";

/* Nennt ein Beleg aus OpenBuch den Empfänger hinter dem Sammelkontakt (#4486), gehören auch Kundenlink und Entwurf zur Durchsicht zu ihm */
describe.skipIf(!testDatabaseUrl)("Empfänger hinter einem Sammelkontakt: Kundenlink und eigener Empfänger (Postgres)", () => {
  let sql: postgres.Sql;
  let db: typeof import("../../db/index.ts").db;
  let rechnungen: typeof import("../rechnungen/index.ts");
  let links: typeof import("../kundenlinks/index.ts");
  let withActor: typeof import("../../db/actor.ts").withActor;
  let portal: typeof import("./beleg.ts");
  let originalId = "";
  let contactId = "";
  const actor = "test-user";
  const today = "2026-10-20";
  const erika = { name: "Erika Muster", strasse: "Gartenweg 5", plz: "80331", ort: "München", land: "DE", email: "erika.muster@example.com" };
  const max = { name: "Max Neu", strasse: "Ringstraße 1", plz: "10115", ort: "Berlin", land: "DE", email: "max.neu@example.com" };
  const leistung = { description: "Poster", quantity: 1000, unit: "Stk." as const, unitPrice: 10_000, taxRate: 1900 as const };

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ db } = await import("../../db/index.ts"));
    rechnungen = await import("../rechnungen/index.ts");
    links = await import("../kundenlinks/index.ts");
    ({ withActor } = await import("../../db/actor.ts"));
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

  async function ersatz(empfaenger?: typeof erika | null, ersetzt = originalId) {
    const [original] = await sql`select service_from, service_to from invoices where id = ${ersetzt}`;
    const entwurf = await rechnungen.createDraft(
      actor,
      rechnungen.draftSchema.parse({
        ...{ contactId, issueDate: today, serviceFrom: original!.service_from ?? today, serviceTo: original!.service_to ?? today },
        ...{ paymentTermDays: 14, format: "zugferd", note: "", lines: [leistung], replacesInvoiceId: ersetzt },
        ...(empfaenger === undefined ? {} : { empfaenger }),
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

  describe("Rechnung mit eigenem Empfänger statt dem der ursprünglichen", () => {
    const kaeufer = async (id: string) => empfaengerAusXml((await sql`select xml from invoices where id = ${id}`)[0]!.xml)?.name;
    async function anMax() {
      await rechnungen.cancelInvoice(actor, originalId, today);
      return rechnungen.finalizeInvoice(actor, await ersatz(max), kleinunternehmerStand);
    }

    it("ihr Storno geht an ihn; die nächste Ersatzrechnung ohne eigenen meint den Sammelkontakt, ihr Storno auch", async () => {
      const rechnung = await anMax();
      const { nachfolgeKaeufer } = await import("../rechnungen/beleg-kaeufer.ts");
      expect(await nachfolgeKaeufer(rechnung)).toEqual({ kaeufer: null, fehlt: false });
      const storno = await rechnungen.cancelInvoice(actor, rechnung.id, today);
      expect(await kaeufer(storno.id)).toBe(max.name);
      expect((await rechnungen.invoiceMailDraft(storno.id)).to).toBe(max.email);

      const { id } = await rechnungen.finalizeInvoice(actor, await ersatz(null, rechnung.id), kleinunternehmerStand);
      expect(await kaeufer(id)).toBe("Webshop-Kunden");
      expect(await kaeufer((await rechnungen.cancelInvoice(actor, id, today)).id)).toBe("Webshop-Kunden");
    }, 60_000);

    it("ihre Korrektur geht an ihn, das Storno von beiden auch", async () => {
      const rechnung = await anMax();
      const { id } = await rechnungen.createCorrection(actor, rechnung.id, today);
      // Eine Korrektur über den ganzen Betrag wäre ein Storno: nur die Hälfte mindern
      await sql`update invoice_lines set unit_price = -5000, net = -5000 where invoice_id = ${id}`;
      await sql`update invoices set net = -5000, tax = -950, gross = -5950 where id = ${id}`;
      await sql`update invoice_taxes set base = -5000, tax = -950 where invoice_id = ${id}`;
      await rechnungen.finalizeInvoice(actor, id, kleinunternehmerStand);
      await rechnungen.cancelInvoice(actor, rechnung.id, today);
      const belege = await sql`select kind, xml from invoices where corrects_id in (${rechnung.id}, ${id}) order by kind::text`;
      expect(belege.map(({ kind, xml }) => [kind, empfaengerAusXml(xml)?.name])).toEqual([
        ["korrektur", max.name],
        ["storno", max.name],
        ["storno", max.name],
      ]);
    }, 60_000);
  });

  describe("Mahnung geht an den Empfänger der Rechnung (#4485)", () => {
    const mahnung = async (invoiceId: string) => {
      const eingabe = { invoiceId, level: 1, dueDate: "2026-12-01", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" } as const;
      return (await rechnungen.createDunning(actor, eingabe, "2026-11-15")).id;
    };
    const fakten = async (id: string) => (await links.belegFakten({ kind: "mahnung", id }, db))!;

    it("nennt ihn im Kundenportal, und seine Postleitzahl öffnet den Link, auch bei einer übernommenen Rechnung", async () => {
      await links.savePortalSettings(actor, { active: true, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
      const uebernommen = await mahnung(originalId);
      await rechnungen.cancelInvoice(actor, originalId, today);
      const invoiceId = await ersatz();
      await rechnungen.finalizeInvoice(actor, invoiceId, kleinunternehmerStand);
      const { linkOeffnen } = await import("./zugang.ts");
      const { anfrage, tokenAus } = await import("./test-portal.ts");
      for (const id of [uebernommen, await mahnung(invoiceId)]) {
        const { ansicht, buyer } = (await portal.ladeBeleg({ kind: "mahnung", id }))!;
        expect(ansicht.kunde).toBe(erika.name);
        expect(buyer).toEqual((await fakten(id)).buyer);
        expect(await links.codeAdressen(await fakten(id), db)).toEqual([erika.email]);
        const token = tokenAus((await links.createLink(actor, { kind: "mahnung", id })).url);
        const oeffnen = async (plz: string) => (await linkOeffnen(anfrage(), token, plz)).art;
        // Frühere Mahnungen nannten den Sammelkontakt
        expect([await oeffnen(erika.plz), await oeffnen("93047"), await oeffnen("10115")]).toEqual(["offen", "offen", "falsch"]);
      }
    }, 60_000);

    it("steht er nur in der E-Rechnung, fragt der Link nach einem Code an die Adresse der E-Mail", async () => {
      await links.savePortalSettings(actor, { active: true, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
      await ohneTrigger(sql, (tx) => tx`update invoices set buyer = buyer - 'empfaenger' where id = ${originalId}`);
      const id = await mahnung(originalId);
      expect((await portal.ladeBeleg({ kind: "mahnung", id }))!.ansicht.kunde).toBe(erika.name);
      expect(await links.codeAdressen(await fakten(id), db)).toEqual([]);
      await withActor(actor, (tx) => links.insertLink(tx, actor, { kind: "mahnung", id }, { origin: "mail", recipient: erika.email }));
      expect(await sql`select challenge, recipient from openbuch_document_links where dunning_id = ${id}`).toMatchObject([
        { challenge: "code", recipient: erika.email },
      ]);
    }, 60_000);
  });

  it("Storno, das den Empfänger nur gespeichert hat und auf dem Blatt den Sammelkontakt nennt: beide Postleitzahlen öffnen den Link", async () => {
    const { savePortalSettings } = links;
    await savePortalSettings(actor, { active: true, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
    const { id } = await rechnungen.cancelInvoice(actor, originalId, today);
    const { linkOeffnen } = await import("./zugang.ts");
    const { anfrage, tokenAus } = await import("./test-portal.ts");
    const token = tokenAus((await links.createLink(actor, { kind: "rechnung", id })).url);
    const oeffnen = async (plz: string) => (await linkOeffnen(anfrage(), token, plz)).art;
    expect([await oeffnen(erika.plz), await oeffnen("93047")]).toEqual(["offen", "falsch"]);

    // So sahen Stornos aus, bevor OpenBuch den Empfänger auf dem Blatt nannte (#4486)
    await ohneTrigger(sql, (tx) => tx`update invoices set xml = replace(xml, ${erika.name}, 'Webshop-Kunden') where id = ${id}`);
    expect([await oeffnen(erika.plz), await oeffnen("93047"), await oeffnen("10115")]).toEqual(["offen", "offen", "falsch"]);
    expect((await portal.ladeBeleg({ kind: "rechnung", id }))!.ansicht.kunde).toBe("Webshop-Kunden");
  }, 60_000);

  it("Entwurf der Ersatzrechnung zur Durchsicht geht an den Empfänger, nicht an den Sammelkontakt", async () => {
    await rechnungen.cancelInvoice(actor, originalId, today);
    const entwurf = await rechnungen.belegMailDraft("rechnungsentwurf", await ersatz());
    expect(entwurf).toMatchObject({ to: erika.email, empfaengerQuelle: "vom Beleg" });
  }, 60_000);
});
