import { addDays } from "@haben/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mitKontierung } from "../modules/belege/test-kontierung.ts";
import { actor, vorabUmgebung } from "../modules/zahlungen/test-vorab.ts";
import { zahlungUndBeleg } from "../modules/zahlungen/test-zahlung-und-beleg.ts";
import { leeren, testDatabaseUrl } from "../test-db.ts";
import { today } from "../today.ts";

/* Belege, die schon bezahlt sind, ersetzt oder verrechnet werden, und die Rückfrage zur abgegebenen Voranmeldung (#4413). Alle Daten sind erfunden. */

vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {}, readMiddleware: {} }));

const rufe = (fn: unknown, data: object, voranmeldungen?: string[]) =>
  (fn as (args: object) => Promise<unknown>)({ data: { ...data, voranmeldungen }, context: { user: { id: actor } } });
const frage = (month: number, vorsteuer: number, year = 2026) => ({ status: "voranmeldung", betroffen: [{ year, month, umsatzsteuer: 0, vorsteuer }] });
const FRAGE = frage(9, 1_900);

describe.skipIf(!testDatabaseUrl)("Beleg in einem abgegebenen Zeitraum (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { beleg, alsKategorie, einmalGezahlt, antworte } = zahlungUndBeleg(u);
  const status = async (id: string) => (await u.sql`select status from documents where id = ${id}`)[0]!.status;
  const version = async (id: string) => u.m.documents.belegVersion((await u.m.documents.getDocument(id))!.document);

  const abgegeben = (year: number, month: number) =>
    u.sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (${year}, ${month}, 'sent', 'manuell', now(), now())`;
  const buchungen = async () => (await u.sql`select id from journal_entries`).length;
  const fragtErst = async (fn: unknown, data: object, erwartet: object, voranmeldung: string) => {
    const vorher = await buchungen();
    expect(await rufe(fn, data)).toEqual(erwartet);
    expect(await buchungen()).toBe(vorher);
    const ergebnis = await rufe(fn, data, [voranmeldung]);
    expect(ergebnis).not.toMatchObject({ status: "voranmeldung" });
    expect(await buchungen()).toBeGreaterThan(vorher);
    return ergebnis;
  };
  /** Die Leistung kommt später: Die Vorsteuer zählt erst mit der Zahlung (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG) */
  const anzahlung = async (teil: object = {}, betrag = 11_900) => {
    const id = await beleg({ serviceFrom: "2027-01-20", serviceTo: null, ...teil }, betrag);
    await u.m.documents.bookDocument(actor, id);
    return id;
  };

  beforeEach(async () => {
    await leeren(u.sql)`truncate vat_returns, self_billings cascade`;
    await abgegeben(2026, 9);
  });

  it("vor dem Buchen bezahlt: Erst nach „Trotzdem buchen“ ist der Beleg gebucht und seine Zahlung zugeordnet", async () => {
    const { bookDocumentFn } = await import("./documents.ts");
    const id = await beleg();
    const umsatz = await u.abbuchung(null, { zweck: "Danke" });
    await antworte(umsatz, [id], true);
    const data = { id, version: await version(id) };
    expect(await rufe(bookDocumentFn, data)).toEqual(FRAGE);
    expect(await status(id)).toBe("neu");
    expect(await u.sql`select id from allocations`).toHaveLength(0);
    expect(await rufe(bookDocumentFn, data, ["2026-09"])).toEqual({ ok: true });
    await einmalGezahlt(id);
  });

  it("schon als Kategorie gebucht: Umhängen beim Buchen fragt, und bis dahin bleibt die Zahlung, wo sie ist", async () => {
    const { bucheMitUmhaengenFn } = await import("./bank-abgleich.ts");
    const umsatz = await u.abbuchung(null);
    await alsKategorie(umsatz);
    const id = await beleg();
    const data = { id, transactionId: umsatz, version: await version(id) };
    expect(await rufe(bucheMitUmhaengenFn, data)).toEqual(FRAGE);
    expect(await status(id)).toBe("neu");
    expect(await u.sql`select category from allocations where transaction_id = ${umsatz}`).toEqual([{ category: "buero" }]);
    expect(await rufe(bucheMitUmhaengenFn, data, ["2026-09"])).toEqual({ ok: true });
    await einmalGezahlt(id);
  });

  it("durch die korrigierte Datei ersetzen fragt, und bis dahin bleibt der alte Beleg gebucht und bezahlt", async () => {
    const { ersetzeBelegFn } = await import("./openbuch-belege.ts");
    await abgegeben(2026, 11);
    const november = { documentDate: "2026-11-12", dueDate: null };
    const altId = await beleg({ ...november, invoiceNumber: "K-1" }, 23_800);
    await u.m.documents.bookDocument(actor, altId);
    const transactionId = await u.abbuchung(null, { betrag: 23_800, tag: "2026-12-01", zweck: "K-1" });
    await u.m.bank.allocate(actor, { kind: "document", documentId: altId, transactionId, amount: -23_800 });
    const neuId = await beleg({ ...november, invoiceNumber: "K-1a" }, 35_700);
    const allocationIds = (await u.m.documents.ersatzAngaben(altId, neuId)).zuordnungen.map((z) => z.id);
    const data = { altId, neuId, buchen: true, allocationIds };
    expect(await rufe(ersetzeBelegFn, data)).toEqual(frage(11, 5_700));
    expect([await status(altId), await status(neuId)]).toEqual(["gebucht", "neu"]);
    expect(await u.sql`select id from document_cancellations`).toHaveLength(0);
    expect(await u.m.bank.openAmount(altId)).toBe(0);
    expect(await rufe(ersetzeBelegFn, data, ["2026-11"])).toMatchObject({ neuId, gebucht: true });
    expect(await status(neuId)).toBe("gebucht");
    expect(await u.m.bank.openAmount(neuId)).toBe(11_900);
  });

  it("„Ja, gehört dazu“ zu einer Abbuchung für zwei Belege fragt, wenn einer davon eine Anzahlung ist", async () => {
    const { beantworteZahlungFn } = await import("./bank-abgleich.ts");
    const tag = today();
    const [year, month] = tag.split("-").map(Number);
    await abgegeben(year!, month!);
    const ids = [await offen("M-7", 119_000, { serviceFrom: addDays(tag, 70), serviceTo: null }), await offen("M-8", 59_500)];
    await u.ueberweisen(ids);
    for (const id of ids) await u.m.documents.bookDocument(actor, id);
    const transactionId = await u.abbuchung(null, { betrag: 178_500, tag, iban: null, zweck: "SAMMELUEBERWEISUNG", name: "" });
    const data = { transactionId, documentIds: ids, gehoert: true };
    expect(await fragtErst(beantworteZahlungFn, data, frage(month!, 19_000, year), tag.slice(0, 7))).toEqual({ ok: true });
    expect([await u.m.bank.openAmount(ids[0]!), await u.m.bank.openAmount(ids[1]!)]).toEqual([0, 0]);
  });
  const offen = async (nummer: string, betrag: number, teil: object = {}) => {
    const id = await u.offenerBeleg(betrag, { invoiceNumber: nummer, ...teil });
    await u.vorab(id, { zweck: nummer, betrag });
    return id;
  };

  it("eine Anzahlung privat bezahlen", async () => {
    const { erfasseBelegzahlungFn } = await import("./beleg-zahlung.ts");
    const data = { documentId: await anzahlung(), weg: "privat", date: "2026-09-20", amount: 11_900, skonto: false, offen: 11_900 };
    await fragtErst(erfasseBelegzahlungFn, data, FRAGE, "2026-09");
  });

  it("eine Anzahlung, die ein Gesellschafter als Darlehen bezahlt", async () => {
    const { belegUeberFn } = await import("./posten.ts");
    const posten = await import("../modules/posten/index.ts");
    const postenId = crypto.randomUUID();
    await u.sql`update company set rechtsform = 'ug'`;
    await posten.postenAnlegen(actor, { id: postenId, art: "gesellschafterdarlehen", bezeichnung: "Darlehen Beispiel", beginn: "2026-09-01" });
    await fragtErst(belegUeberFn, { postenId, documentId: await anzahlung(), date: "2026-09-20", amount: 11_900 }, FRAGE, "2026-09");
  });

  it("eine Anzahlung mit der Gutschrift des Lieferanten verrechnen", async () => {
    const { settleDocumentsFn } = await import("./beleg-verrechnung.ts");
    const gutschrift = await beleg({ invoiceNumber: "G-1" }, -11_900);
    await u.m.documents.bookDocument(actor, gutschrift);
    const data = { documentId: await anzahlung(), counterDocumentId: gutschrift, amount: 11_900, date: "2026-09-20", note: "Gutschrift G-1" };
    await fragtErst(settleDocumentsFn, data, FRAGE, "2026-09");
  });

  it("eine selbst ausgestellte Gutschrift festschreiben", async () => {
    const { finalizeSelfBilling } = await import("./self-billings.ts");
    const [year, month] = today().split("-").map(Number);
    await abgegeben(year!, month!);
    await u.sql`update company set iban = 'DE89370400440532013000'`;
    const [lieferant] = await u.sql`insert into contacts (name, strasse, plz, ort, land, email, ust_id, iban, is_customer, is_supplier)
      values ('Studio Beispiel', 'Musterweg 7', '50667', 'Köln', 'DE', 'studio@example.com', 'DE987654321', 'DE02120300000000202051', false, true) returning id`;
    const input = {
      ...{ contactId: lieferant!.id, supplierTaxNumber: "", supplierSmallBusiness: false, serviceFrom: null, serviceTo: "2026-12-31", paymentTermDays: 14 },
      ...{ category: "fremdleistung", priceMode: "netto", intro: "", note: "" },
      lines: [{ description: "Gestaltung", quantity: 1_000, unit: "Std.", unitPrice: 10_000, taxRate: 1900 }],
    };
    await fragtErst(finalizeSelfBilling, { requestId: crypto.randomUUID(), input }, frage(month!, 1_900, year), today().slice(0, 7));
  });
});
