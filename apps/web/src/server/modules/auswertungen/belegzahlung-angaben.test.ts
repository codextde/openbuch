import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "../belege/beleg-schema.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { umsatzMit } from "./test-umsatz.ts";

/** Angaben zur Zahlung am Beleg: Abbuchung, eigene IBAN, Skonto; dazu die Abbuchung eigener Überweisungen. Alle Daten sind erfunden. */
const LIEFERANT_IBAN = "DE02120300000000202051";
const HEUTE = "2026-10-05";

describe.skipIf(!testDatabaseUrl)("Angaben zur Zahlung am Beleg (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();

  async function beleg(angaben: Partial<DocumentInput> = {}, buchen = true) {
    const documents = await import("../belege/index.ts");
    u.zaehler += 1;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 91, u.zaehler % 256, Math.floor(u.zaehler / 256)]),
      filename: `angaben-${u.zaehler}.jpg`,
    });
    await documents.updateDocument(actor, id, {
      supplierName: "Papierwerk Beispiel GmbH",
      supplierUstId: "",
      invoiceNumber: `P-${u.zaehler}`,
      documentDate: "2026-10-01",
      dueDate: "2026-10-31",
      payment: "bank",
      note: "",
      amounts: [{ taxRate: 1900, net: 100_000, tax: 19_000 }],
      positions: [{ category: "software", taxRate: 1900, net: 100_000 }],
      ...angaben,
    } as DocumentInput);
    if (buchen) await documents.bookDocument(actor, id);
    return id;
  }
  const angaben = (documentId: string, mehr: object) => u.bank.setzeZahlungsangaben(actor, { documentId, abbuchung: false, ...mehr });
  const kandidat = async (id: string) => (await u.bank.transferCandidates([id]))[0];
  const girocode = async (id: string) => (await import("../bank/beleg-girocode.ts")).belegGirocode(id, HEUTE);

  it("„Wird abgebucht“: kein Überweisungsvorschlag, kein GiroCode, der Beleg bleibt offen", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await beleg();
    await angaben(id, { iban: LIEFERANT_IBAN });
    expect(await kandidat(id)).toMatchObject({ iban: LIEFERANT_IBAN, problem: null });
    expect((await girocode(id))?.varianten).toHaveLength(1);
    await angaben(id, { abbuchung: true, abbuchungAm: "2026-10-12", mandat: "M-1" });
    expect(await kandidat(id)).toBeUndefined();
    expect(await girocode(id)).toBeNull();
    expect(await u.bank.openAmount(id)).toBe(119_000);
    const { openPositions } = await import("./index.ts");
    expect((await openPositions(HEUTE)).payables.map((p) => p.id)).toEqual([id]);
    // Sieben Tage nach dem angekündigten Tag fehlt sie
    expect((await u.bank.zahlungshinweise("2026-10-19")).abbuchungen).toEqual([]);
    expect((await u.bank.zahlungshinweise("2026-10-20")).abbuchungen).toMatchObject([{ id, offen: 119_000 }]);
  });

  it("merkt sich je Lieferant, dass er abbucht", async () => {
    const erster = await beleg();
    await angaben(erster, { abbuchung: true, mandat: "M-77" });
    const zweiter = await beleg({ dueDate: "2026-11-03" }, false);
    const { withActor } = await import("../../db/actor.ts");
    await withActor(actor, (tx) => u.bank.uebernimmAbbuchung(tx, actor, zweiter));
    expect((await u.bank.zahlungswegAmBeleg(zweiter, HEUTE)).angaben).toMatchObject({ abbuchung: true, mandat: "M-77", abbuchungAm: "2026-11-03" });
    const fremder = await beleg({ supplierName: "Andere Firma AG" }, false);
    await withActor(actor, (tx) => u.bank.uebernimmAbbuchung(tx, actor, fremder));
    expect((await u.bank.zahlungswegAmBeleg(fremder, HEUTE)).angaben.abbuchung).toBe(false);
  });

  it("eine eingetragene IBAN gilt, kennt der Kontakt eine andere, ist erst zu entscheiden", async () => {
    const id = await beleg();
    await expect(angaben(id, { iban: "DE02120300000000202052" })).rejects.toThrow("Prüfziffer");
    await angaben(id, { iban: LIEFERANT_IBAN });
    expect(await kandidat(id)).toMatchObject({ iban: LIEFERANT_IBAN, problem: null });
    await u.sql`update contacts set iban = 'DE02100100100006820101', is_supplier = true where id = ${u.contactId}`;
    const mitKontakt = await beleg({ supplierContactId: u.contactId });
    expect((await kandidat(mitKontakt))?.iban).toBe("DE02100100100006820101");
    await angaben(mitKontakt, { iban: LIEFERANT_IBAN });
    const gesperrt = await kandidat(mitKontakt);
    expect(gesperrt?.problem).toBeTruthy();
  });

  it("Skonto am Beleg: GiroCode mit Abzug, Vorschlag im Abgleich, Rest als erhaltenes Skonto mit weniger Vorsteuer", async () => {
    const id = await beleg();
    await angaben(id, { iban: LIEFERANT_IBAN, skonto: { percent: 200, days: 14 } });
    expect((await girocode(id))?.varianten.map((v) => v.amount)).toEqual([119_000, 116_620]);
    expect((await u.bank.zahlungswegAmBeleg(id, HEUTE)).skonto).toMatchObject({ until: "2026-10-15", amount: 2_380 });
    const transactionId = await umsatzMit(u, { betrag: -116_620, datum: "2026-10-09", name: "Papierwerk Beispiel GmbH" });
    const { transactionDetail } = await import("../bank/transaction-detail.ts");
    const [bester] = (await transactionDetail(transactionId))!.suggestions;
    expect(bester).toMatchObject({ item: { id }, skonto: -2_380 });
    await u.bank.allocateWithRest(actor, {
      transactionId,
      offen: -116_620,
      target: { kind: "document", documentId: id },
      rest: "skontoErhalten",
      restBetrag: -2_380,
    });
    expect(await u.bank.openAmount(id)).toBe(0);
    const [vorsteuer] = await u.sql<{ saldo: number }[]>`select sum(debit - credit)::int as saldo from journal_lines where account = '1576'`;
    expect(vorsteuer!.saldo).toBe(19_000 - 380);
  });

  it("bucht die Abbuchung einer eigenen Überweisung ohne Klick, aber nur mit Referenz und genauem Betrag", async () => {
    await u.sql`update bank_accounts set auto_allocation_enabled = true where id = ${u.kontoId}`;
    const [erster, zweiter] = [await beleg(), await beleg()];
    for (const id of [erster, zweiter]) await angaben(id, { iban: LIEFERANT_IBAN });
    await u.bank.createSepaTransfer(
      actor,
      {
        bankAccountId: u.kontoId,
        executionDate: "2026-10-06",
        items: [erster, zweiter].map((documentId) => ({ documentId, iban: LIEFERANT_IBAN, skonto: false })),
      },
      new Date("2026-10-05T10:00:00Z"),
    );
    const referenzen = await u.sql<{ document_id: string; end_to_end_id: string }[]>`select document_id, end_to_end_id from sepa_transfer_items`;
    const referenz = (id: string) => referenzen.find((r) => r.document_id === id)!.end_to_end_id;
    await umsatzMit(u, { betrag: -119_000, datum: "2026-10-07", name: "Papierwerk Beispiel GmbH", zweck: `Danke ${referenz(erster)}` });
    await umsatzMit(u, { betrag: -118_000, datum: "2026-10-07", name: "Papierwerk Beispiel GmbH", zweck: `Danke ${referenz(zweiter)}` });
    const { automatischZuordnen } = await import("../bank/auto-zuordnung.ts");
    expect(await automatischZuordnen()).toMatchObject({ gebucht: 1, fehler: [] });
    expect(await u.bank.openAmount(erster)).toBe(0);
    expect(await u.bank.openAmount(zweiter)).toBe(119_000);
  });
});
