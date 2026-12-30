import { computeInvoiceTotals } from "@haben/core";
import type { InvoiceDocument } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";
import type { MailTransport, OutgoingMail } from "../../mail/transport.ts";
import { pdfAbweichungen } from "./e-rechnung-pdf-abgleich.ts";

/* E-Rechnung am Beleg: Prüfung, Bitte um Korrektur und das Ersetzen samt Zahlung */

describe("PDF und XML einer ZUGFeRD-Rechnung vergleichen", () => {
  const rechnung = { number: "RE-2026/17", gross: 123_456, currency: "EUR", iban: "DE89370400440532013000" };
  const zeilen = (...texte: string[]) => texte.map((text, i) => ({ text, page: 1, x: 0, y: i, width: 1, height: 1 })) as never;

  it("findet nichts, wenn Nummer, Betrag und IBAN übereinstimmen, auch anders geschrieben", () => {
    expect(pdfAbweichungen(rechnung, zeilen("Rechnung RE-2026 / 17", "Gesamt 1.234,56 €", "IBAN DE89 3704 0044 0532 0130 00"))).toEqual([]);
    expect(pdfAbweichungen(rechnung, zeilen("Invoice RE-2026/17", "Total EUR 1,234.56", "IBAN DE89370400440532013000 BIC COBADEFF"))).toEqual([]);
  });

  it("warnt bei anderer Nummer, anderem Betrag und anderer IBAN", () => {
    const befunde = pdfAbweichungen(rechnung, zeilen("Rechnung RE-2026/18", "Gesamt 1.243,56 €", "IBAN DE02 1001 0010 0006 8201 01"));
    expect(befunde.map((b) => b.feld)).toEqual(["Rechnungsnummer", "Gesamt", "IBAN"]);
    expect(befunde.every((b) => b.stufe === "warnung" && !b.vorsteuer)).toBe(true);
  });

  it("schweigt ohne Text im PDF, etwa bei einem Scan", () => {
    expect(pdfAbweichungen(rechnung, null)).toEqual([]);
    expect(pdfAbweichungen(rechnung, [])).toEqual([]);
  });
});

describe.skipIf(!testDatabaseUrl)("E-Rechnung am Beleg (Postgres)", () => {
  let belege: typeof import("../index.ts");
  let bank: typeof import("../../bank/index.ts");
  let dokumente: typeof import("@haben/dokumente");
  let mail: typeof import("../../mail/mail.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const gesendet: OutgoingMail[] = [];
  const lauf = { nr: 0 };

  beforeAll(async () => {
    sql = await setupTestDb({ echtePdf: true });
    belege = await import("../index.ts");
    bank = await import("../../bank/index.ts");
    dokumente = await import("@haben/dokumente");
    mail = await import("../../mail/mail.ts");
    mail.setMailTransportForTests((): MailTransport => ({ sendMail: async (m) => void gesendet.push(m) }));
  });
  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist") {
    gesendet.length = 0;
    await leeren(sql)`truncate openbuch_beleg_anforderungen, openbuch_e_rechnung_pruefungen, document_cancellations, vat_returns, write_offs, allocations,
      bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, document_splits, document_amounts, documents, mail_log, mail_settings,
      year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen})`;
  }
  beforeEach(() => reset());

  function rechnung(netto: number, mehr: Partial<InvoiceDocument> = {}): InvoiceDocument {
    const lines = [{ description: "Server im August", quantity: 1000, unitPrice: netto, taxRate: 1900 as const }];
    return {
      kind: "rechnung",
      format: "xrechnung-cii",
      number: `R-${++lauf.nr}`,
      issueDate: "2026-09-10",
      dueDate: "2026-09-24",
      paymentTermDays: 14,
      serviceFrom: "2026-08-01",
      serviceTo: "2026-08-31",
      currency: "EUR",
      seller: {
        name: "Rechenzentrum Nord GmbH",
        strasse: "Hafenstraße 3",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "buchhaltung@rz-nord.example",
        telefon: "+49 40 123456",
        ustId: "DE812871812",
        iban: "DE92760700120750007700",
      },
      buyer: { name: "Testfirma", strasse: "Musterstraße 1", plz: "93047", ort: "Regensburg", land: "DE", email: "rechnung@example.com" },
      lines: lines.map((line, i) => ({ ...line, position: i + 1, unit: "Stk.", net: line.unitPrice })),
      totals: computeInvoiceTotals(lines, "netto", null),
      ...mehr,
    };
  }
  const xml = async (doc: InvoiceDocument) => (await dokumente.buildEInvoice(doc)).xml!;
  const alsDatei = (text: string) => ({ bytes: new TextEncoder().encode(text), filename: `rechnung-${lauf.nr}.xml` });
  const laden = async (text: string) => (await belege.uploadDocument(actor, alsDatei(text))).id;
  const beleg = async (id: string) => (await belege.getDocument(id))!.document;

  /** Kategorie setzen wie im Formular und buchen */
  async function buche(id: string) {
    const stand = (await belege.getDocument(id))!;
    await sql`update document_splits set category = 'software' where document_id = ${id}`;
    await sql`update documents set note = 'Vertrag 4711' where id = ${id}`;
    await belege.bookDocument(actor, id);
    return stand.document;
  }

  async function umsatz(betrag: string) {
    const zweck = `Zahlung-${++lauf.nr}`;
    const csv =
      `"Girokonto";"DE89 3704 0044 0532 0130 00"\n\n` +
      `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n` +
      `"20.09.26";"20.09.26";"Gebucht";"Testfirma";"Rechenzentrum Nord GmbH";"${zweck}";"Ausgang";"DE92760700120750007700";"${betrag}";"";"";""\n`;
    await bank.importStatement(actor, { bytes: new TextEncoder().encode(csv), filename: `${zweck}.csv` }, null);
    return (await sql`select id from bank_transactions where purpose = ${zweck}`)[0]!.id as string;
  }

  it("prüft beim ersten Öffnen, hält das Ergebnis fest und kennt den Ansprechpartner", async () => {
    const text = (await xml(rechnung(10_000))).replace(/Rechenzentrum Nord GmbH/, "");
    const id = await laden(text);
    const eRechnung = (await belege.eRechnungAmBeleg(await beleg(id)))!;
    expect(eRechnung.quelle).toBe("xrechnung");
    expect(eRechnung.befunde).toContainEqual(expect.objectContaining({ regel: "BR-06", stufe: "fehler", vorsteuer: true }));
    expect(eRechnung.ansprechpartner).toBe("buchhaltung@rz-nord.example");
    await belege.eRechnungAmBeleg(await beleg(id));
    const gespeichert = await sql`select befunde from openbuch_e_rechnung_pruefungen where document_id = ${id}`;
    expect(gespeichert).toHaveLength(1);
    expect(gespeichert[0]!.befunde).toEqual(eRechnung.befunde);
  });

  it("liest das XML aus einem ZUGFeRD-PDF und findet zwischen PDF und XML keinen Unterschied", async () => {
    const { pdf } = await dokumente.buildEInvoice(rechnung(10_000, { format: "zugferd" }));
    const { id } = await belege.uploadDocument(actor, { bytes: pdf, filename: "rechnung.pdf" });
    const eRechnung = (await belege.eRechnungAmBeleg(await beleg(id)))!;
    expect(eRechnung.quelle).toBe("zugferd");
    expect(eRechnung.befunde.filter((b) => b.regel === "PDF" || b.stufe === "fehler")).toEqual([]);
    expect(await belege.eRechnungXmlDatei(id)).toMatchObject({ filename: "rechnung.xml", xml: expect.stringContaining("CrossIndustryInvoice") });
  });

  it("nennt beim XML allein die Kodierung, in der es herauskommt", async () => {
    const text = (await xml(rechnung(10_000))).replace(/^<\?xml[^>]*\?>/, '<?xml version="1.0" encoding="ISO-8859-1"?>');
    const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array(Buffer.from(text, "latin1")), filename: "rechnung.xml" });
    const datei = (await belege.eRechnungXmlDatei(id))!;
    expect(datei.xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>/);
    expect(datei.xml).toContain("Regensburg");
  });

  it("lässt danach einmal die amtlichen Regeln laufen und legt ihre Befunde dazu", async () => {
    // Ein leeres Element verbietet nur die amtliche Regel; die falsche Summe melden beide, auf Deutsch zählt
    const text = (await xml(rechnung(10_000)))
      .replace(/(<ram:GrandTotalAmount[^>]*>)[^<]+/, "$11.00")
      .replace("<ram:DefinedTradeContact>", "<ram:DefinedTradeContact><ram:DepartmentName></ram:DepartmentName>");
    const id = await laden(text);
    const vorher = (await belege.eRechnungAmBeleg(await beleg(id)))!;
    expect(vorher.amtlich).toBe("offen");
    await belege.amtlichPruefen(id);
    const { amtlich, befunde } = (await belege.eRechnungAmBeleg(await beleg(id)))!;
    expect(amtlich).toBe("geprueft");
    expect(befunde.slice(0, vorher.befunde.length)).toEqual(vorher.befunde);
    expect(befunde.filter((b) => b.regel === "BR-CO-15")).toMatchObject([{ gruppe: "rechnung" }]);
    expect(befunde).toContainEqual(
      expect.objectContaining({ regel: "PEPPOL-EN16931-R008", gruppe: "amtlich", stufe: "fehler", feld: "DepartmentName", sprache: "en", vorsteuer: false }),
    );
    const spur = () => sql`select count(*)::int as n from audit_log where table_name = 'openbuch_e_rechnung_pruefungen'`;
    const [{ n }] = (await spur()) as unknown as [{ n: number }];
    await belege.amtlichPruefen(id);
    expect((await spur())[0]!.n).toBe(n);
  });

  it("ein PDF ohne Rechnungsdaten ist keine E-Rechnung", async () => {
    const id = await laden(await xml(rechnung(10_000)));
    expect(await belege.eRechnungAmBeleg({ ...(await beleg(id)), mimeType: "image/jpeg", extractedBy: null, extraction: null })).toBeNull();
  });

  it("schaltet die Vorsteuer aus und wieder ein, aber nicht am gebuchten Beleg", async () => {
    const id = await laden(await xml(rechnung(10_000)));
    await belege.ohneVorsteuer(actor, id, true);
    expect((await beleg(id)).vorsteuerAnteil).toBe(0);
    await belege.ohneVorsteuer(actor, id, false);
    expect((await beleg(id)).vorsteuerAnteil).toBeNull();
    await belege.ohneVorsteuer(actor, id, true);
    await buche(id);
    expect(await sql`select sum(debit)::int as soll from journal_lines where account = '1576'`).toEqual([{ soll: null }]);
    await expect(belege.ohneVorsteuer(actor, id, false)).rejects.toThrow(/gebucht/);
  });

  it("schreibt dem Lieferanten mit Rechnung und Prüfbericht und merkt sich die Bitte", async () => {
    const id = await laden((await xml(rechnung(10_000))).replace(/Rechenzentrum Nord GmbH/, ""));
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "rechnung@example.com",
      reminderTo: "ich@example.com",
      remindersEnabled: false,
      reminderDays: [],
    });
    const entwurf = await belege.anforderungEntwurf(id, "Kim Beispiel");
    expect(entwurf).toMatchObject({ configured: true, to: "buchhaltung@rz-nord.example", copyPossible: true });
    expect(entwurf.body).toContain("BR-06");
    const { to, subject, body } = entwurf;
    expect(await belege.korrekturAnfordern(actor, id, { to, subject, body, copyToMe: true })).toMatchObject({ ok: true });
    expect(gesendet).toHaveLength(1);
    expect(gesendet[0]!.attachments!.map((a) => a.filename)).toEqual([`rechnung-${lauf.nr}.xml`, "Pruefbericht.pdf"]);
    expect(
      Buffer.from(gesendet[0]!.attachments![1]!.content as Buffer)
        .subarray(0, 5)
        .toString(),
    ).toBe("%PDF-");
    expect(await belege.anforderungen(id)).toMatchObject([{ empfaenger: "buchhaltung@rz-nord.example" }]);
    expect(await sql`select kind from mail_log`).toEqual([{ kind: "belegkorrektur" }]);
    await expect(belege.korrekturAnfordern(actor, id, { to: "kein", subject, body, copyToMe: false })).rejects.toThrow();
    expect(gesendet).toHaveLength(1);
  });

  for (const kontenrahmen of ["SKR03", "SKR04"] as const)
    for (const versteuerung of ["ist", "soll"] as const)
      it(`ersetzt einen gebuchten und bezahlten Beleg in einem Schritt (${kontenrahmen}, ${versteuerung})`, async () => {
        await reset(kontenrahmen, versteuerung);
        const altId = await laden(await xml(rechnung(10_000)));
        const alt = await buche(altId);
        const tx = await umsatz("-119,00");
        await bank.allocate(actor, { kind: "document", documentId: altId, transactionId: tx, amount: -11_900 });

        const korrigiert = rechnung(10_000, { corrects: { number: alt.invoiceNumber, issueDate: "2026-09-10" } });
        const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(korrigiert)));
        const angaben = await belege.ersatzAngaben(altId, neuId);
        expect(angaben).toMatchObject({ gelesen: true, probleme: [], alt: { gebucht: true }, zuordnungen: [{ amount: -11_900 }] });
        const ergebnis = await belege.ersetzeBeleg(actor, altId, neuId, { buchen: true, allocationIds: angaben.zuordnungen.map((z) => z.id) });
        expect(ergebnis).toEqual({ neuId, gebucht: true, hinweis: null });

        expect(await beleg(neuId)).toMatchObject({ status: "gebucht", replacesDocumentId: altId, note: "Vertrag 4711" });
        expect(await sql`select distinct category from document_splits where document_id = ${neuId}`).toEqual([{ category: "software" }]);
        expect(await sql`select count(*)::int as n from document_cancellations where document_id = ${altId}`).toEqual([{ n: 1 }]);
        // Der Aufwand steht genau einmal, die Bank ist einmal belastet, offen ist nichts
        const salden =
          await sql`select account, sum(debit - credit)::int as saldo from journal_lines group by account having sum(debit - credit) <> 0 order by saldo`;
        expect(salden.map((s) => s.saldo)).toEqual([-11_900, 1_900, 10_000]);
        expect((await bank.transactionDetail(tx))!.transaction.open).toBe(0);
      });

  it("sagt, was offen bleibt, wenn die korrigierte Rechnung niedriger ist", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    await buche(altId);
    const tx = await umsatz("-119,00");
    await bank.allocate(actor, { kind: "document", documentId: altId, transactionId: tx, amount: -11_900 });
    const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(rechnung(8_000))));
    const { zuordnungen } = await belege.ersatzAngaben(altId, neuId);
    const { hinweis } = await belege.ersetzeBeleg(actor, altId, neuId, { buchen: true, allocationIds: zuordnungen.map((z) => z.id) });
    expect(hinweis).toContain("23,80");
    expect((await bank.transactionDetail(tx))!.transaction.open).toBe(-2_380);
  });

  it("lässt den alten Beleg, wie er war, wenn sich der neue nicht buchen lässt", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    await buche(altId);
    const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(rechnung(8_000))));
    await sql`update documents set document_date = null where id = ${neuId}`;
    await expect(belege.ersetzeBeleg(actor, altId, neuId, { buchen: true, allocationIds: [] })).rejects.toThrow();
    expect(await sql`select count(*)::int as n from document_cancellations`).toEqual([{ n: 0 }]);
    expect((await beleg(neuId)).replacesDocumentId).toBeNull();
  });

  it("legt einen offenen Beleg ab und übernimmt seine Kontierung", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    await sql`update document_splits set category = 'software' where document_id = ${altId}`;
    await sql`insert into openbuch_zuwendungen (document_id, art, empfaenger, betrag) values (${altId}, 'geschenk', 'Kim Beispiel', 4000)`;
    const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(rechnung(9_000))));
    expect(await belege.ersetzeBeleg(actor, altId, neuId, { buchen: false, allocationIds: [] })).toMatchObject({ gebucht: false });
    expect(await sql`select empfaenger from openbuch_zuwendungen where document_id = ${neuId}`).toEqual([{ empfaenger: "Kim Beispiel" }]);
    expect((await beleg(altId)).abgelegtAm).not.toBeNull();
    expect(await sql`select category from document_splits where document_id = ${neuId}`).toEqual([{ category: "software" }]);
  });

  const vorsteuer = async () => (await sql`select coalesce(sum(debit - credit), 0)::int as s from journal_lines where account = '1576'`)[0]!.s;

  it("bucht den Ersatz nicht gleich, wenn der alte Beleg zum Teil privat war: Sonst zöge er zu viel Vorsteuer", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    const { document: d } = (await belege.getDocument(altId))!;
    await belege.updateDocument(actor, altId, {
      ...{ supplierName: d.supplierName, supplierUstId: d.supplierUstId, invoiceNumber: d.invoiceNumber, documentDate: d.documentDate!, dueDate: null },
      ...{ payment: "bank", note: "", amounts: [] },
      positions: [
        { category: "telefon", taxRate: 1900, net: 6_000, description: "Anschluss" },
        { category: "privatentnahme", taxRate: 1900, net: 4_000, description: "privat" },
      ],
    });
    await belege.bookDocument(actor, altId);
    expect(await vorsteuer()).toBe(1_140);

    const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(rechnung(10_000))));
    expect((await belege.ersatzAngaben(altId, neuId)).nurEntwurf).toContain("zum Teil privat");
    const ergebnis = await belege.ersetzeBeleg(actor, altId, neuId, { buchen: true, allocationIds: [] });
    expect(ergebnis).toMatchObject({ gebucht: false, hinweis: expect.stringContaining("privaten Teil") });
    expect(await beleg(neuId)).toMatchObject({ status: "neu", replacesDocumentId: altId });
    expect(await vorsteuer()).toBe(0);
  });

  it("übernimmt den abziehbaren Teil an den Ersatz und lässt ihn prüfen", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    await sql`update documents set vorsteuer_anteil = 5000 where id = ${altId}`;
    await buche(altId);
    expect(await vorsteuer()).toBe(950);
    const neuId = await belege.korrekturdatei(actor, altId, alsDatei(await xml(rechnung(10_000))));
    const ergebnis = await belege.ersetzeBeleg(actor, altId, neuId, { buchen: true, allocationIds: [] });
    expect(ergebnis).toMatchObject({ gebucht: false, hinweis: expect.stringContaining("nur zum Teil") });
    await belege.bookDocument(actor, neuId);
    expect(await vorsteuer()).toBe(950);
  });

  it("„Ohne Vorsteuer buchen“ gilt auch für einen Anteil am Steuersatz und bringt ihn auf Wunsch zurück", async () => {
    const id = await laden(await xml(rechnung(10_000)));
    const anteile = async () => [
      (await beleg(id)).vorsteuerAnteil,
      (await sql`select vorsteuer_anteil as a from document_amounts where document_id = ${id}`)[0]!.a,
    ];
    await sql`update document_amounts set vorsteuer_anteil = 6000 where document_id = ${id}`;
    await belege.ohneVorsteuer(actor, id, true);
    expect(await anteile()).toEqual([0, null]);
    await belege.ohneVorsteuer(actor, id, false);
    expect(await anteile()).toEqual([null, 6_000]);
    await belege.ohneVorsteuer(actor, id, true);
    await buche(id);
    expect(await vorsteuer()).toBe(0);
    // Mit der korrigierten Rechnung gilt wieder der Anteil von davor
    const neuId = await belege.korrekturdatei(actor, id, alsDatei(await xml(rechnung(10_000))));
    await belege.ersetzeBeleg(actor, id, neuId, { buchen: true, allocationIds: [] });
    expect((await sql`select vorsteuer_anteil as a from document_amounts where document_id = ${neuId}`)[0]!.a).toBe(6_000);
  });

  it("liest eine Rechnung mit sehr vielen Zeilen im eigenen Prozess und nur einmal", async () => {
    const text = await xml(rechnung(10_000));
    const zeile = /<ram:IncludedSupplyChainTradeLineItem>[\s\S]*?<\/ram:IncludedSupplyChainTradeLineItem>/.exec(text)![0];
    const id = await laden(text);
    const doc = { ...(await beleg(id)), sha256: await ablegen(text.replace(zeile, zeile.repeat(3_000))) };
    // let: Zählt, wie oft der App-Prozess in der Zeit an die Reihe kommt
    let takte = 0;
    const uhr = setInterval(() => takte++, 10);
    const erster = (await belege.eRechnungAmBeleg(doc))!;
    clearInterval(uhr);
    expect(takte).toBeGreaterThan(10);
    expect(erster.ansprechpartner).toBe("buchhaltung@rz-nord.example");
    const start = performance.now();
    await belege.eRechnungAmBeleg(doc);
    expect(performance.now() - start).toBeLessThan(200);
  });
  const ablegen = async (text: string) => (await import("../../../storage.ts")).storeFile(new TextEncoder().encode(text));

  it("nimmt dieselbe Datei und einen gebuchten Beleg nicht als Ersatz", async () => {
    const text = await xml(rechnung(10_000));
    const altId = await laden(text);
    await expect(belege.korrekturdatei(actor, altId, alsDatei(text))).rejects.toThrow(/dieselbe Datei/);
    const andere = await xml(rechnung(10_000));
    await buche(await laden(andere));
    await expect(belege.korrekturdatei(actor, altId, alsDatei(andere))).rejects.toThrow(/schon als eigener Beleg gebucht/);
  });

  it("erkennt den Vorgänger an der genannten Nummer, nicht am Betrag allein", async () => {
    const altId = await laden(await xml(rechnung(10_000)));
    const { invoiceNumber } = await beleg(altId);
    const fremd = await laden(await xml(rechnung(10_000)));
    expect(await belege.moeglicherVorgaenger(await beleg(fremd))).toBeNull();
    const neuId = await laden(await xml(rechnung(12_000, { corrects: { number: invoiceNumber, issueDate: "2026-09-10" } })));
    expect(await belege.moeglicherVorgaenger(await beleg(neuId))).toMatchObject({ id: altId, genannt: true, gebucht: false });
    // Nach einer Bitte um Korrektur genügt derselbe Betrag desselben Lieferanten
    await sql`insert into openbuch_beleg_anforderungen (document_id, empfaenger, betreff, nachricht) values (${altId}, 'a@b.example', 'x', 'y')`;
    expect(await belege.moeglicherVorgaenger(await beleg(fremd))).toMatchObject({ id: altId, genannt: false });
  });
});
