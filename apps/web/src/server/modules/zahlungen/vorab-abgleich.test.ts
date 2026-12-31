import { datumText } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { today } from "../../today.ts";
import { actor, LIEFERANT_IBAN, vorabUmgebung } from "./test-vorab.ts";

/** Die Abbuchung eines Belegs, der vor dem Buchen bezahlt ist, wartet auf ihn. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Abbuchung wartet auf ihren Beleg (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg, stand, ueberweisen, vorab, zeile } = u;

  const regel = async () => {
    const { regelSchema, speichereRegel } = await import("../bank/eigene-regeln.ts");
    const angaben = { name: "Büro", richtung: "ausgang", gegenpartei: "Büro GmbH", art: "kategorie", kategorie: "buero", steuersatz: 0, automatisch: true };
    await speichereRegel(actor, regelSchema.parse(angaben));
  };
  const saldo = async (konto: string) => {
    const [zeile] = await u.sql<{ summe: number }[]>`select coalesce(sum(debit - credit), 0)::int as summe from journal_lines where account = ${konto}`;
    return zeile!.summe;
  };
  const inDerListe = async (id: string) => {
    const { umsatzauswahl } = await import("../bank/umsatzauswahl.ts");
    return (await umsatzauswahl(await u.m.bank.listAccounts(), "alle", "", { feld: "datum", richtung: "ab" })).find((z) => z.id === id)!;
  };
  /** Rechnung über 119,00 €, noch nicht gebucht und mit OpenBuch bezahlt */
  const bezahlt = async (teil: object = {}) => {
    const id = await offenerBeleg(11_900, teil);
    await vorab(id);
    await ueberweisen(id);
    return id;
  };
  const antworte = (transactionId: string, documentId: string, gehoert: boolean) =>
    u.m.bank.beantworteZahlung(actor, { transactionId, documentIds: [documentId], gehoert });
  const direkt = (transactionId: string) => {
    const kategorie = { kategorie: "buero" as const, steuersatz: 0 as const };
    return u.m.bank.allocate(actor, { kind: "kategorie", transactionId, amount: -11_900, kategorie });
  };

  it("eine Regel bucht sie nicht; nach dem Buchen zählt der Beleg einmal als bezahlt", async () => {
    await regel();
    const id = await bezahlt();
    const umsatz = await abbuchung(id);
    expect(await u.m.bank.automatischZuordnen()).toEqual({ gebucht: 0, fehler: [] });
    expect(await inDerListe(umsatz)).toMatchObject({
      hint: "wartet",
      bestaetigung: null,
      zahlungFuer: [{ documentId: id, nummer: "R-77", name: "Büro GmbH", gebucht: false }],
    });
    await u.m.documents.bookDocument(actor, id);
    await u.m.bank.vorabZahlungZuordnen(id);
    expect(await saldo("4930")).toBe(10_000);
    expect(await saldo("1600")).toBe(0);
    expect(await u.m.bank.openAmount(id)).toBe(0);
    expect(await u.sql`select kind, document_id from allocations`).toEqual([{ kind: "document", document_id: id }]);
    expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
  });

  it("nennt die Bank die Referenz nicht, wartet sie über IBAN und Rechnungsnummer", async () => {
    await regel();
    const id = await bezahlt();
    const ohne = await abbuchung(id, { referenz: null });
    // Ein anderer Betrag mit anderem Zweck an dieselbe IBAN gehört nicht zu dieser Rechnung
    const andere = await abbuchung(id, { referenz: null, betrag: 5_000, zweck: "Kartusche" });
    expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(1);
    expect((await inDerListe(andere)).open).toBe(0);
    expect(await inDerListe(ohne)).toMatchObject({ hint: "wartet", open: -11_900 });
  });

  it("von Hand nur nach einer Rückfrage; danach bietet der Beleg keine zweite Zahlung an", async () => {
    const id = await bezahlt();
    const umsatz = await abbuchung(id);
    await expect(direkt(umsatz)).rejects.toThrow("bezahlt Beleg R-77 von Büro GmbH, noch nicht gebucht");
    expect((await u.m.bank.transactionDetail(umsatz))?.zahlungFuer).toMatchObject({ stand: "wartet", belege: [{ documentId: id }] });
    await antworte(umsatz, id, false);
    await antworte(umsatz, id, false);
    expect((await u.m.bank.transactionDetail(umsatz))?.zahlungFuer).toBeNull();
    await direkt(umsatz);
    expect(await u.m.zahlungen.vorabStand("inhaber", id)).toBeNull();
    await u.m.documents.bookDocument(actor, id);
    expect(await stand(id)).toMatchObject({ unterwegs: 11_900, rest: 0 });
    expect(await zeile(id)).toMatchObject({ rueckfragen: ["Der offene Betrag ist schon unterwegs"] });
    expect((await zeile(id))!.hinweise.map((h) => h.text)).toContain(
      `Die Abbuchung vom ${datumText(today())} ist im Bankabgleich anders zugeordnet. Hebe das auf, dann zählt sie für diesen Beleg`,
    );
    await expect(ueberweisen(id)).rejects.toThrow("schon unterwegs");
    expect(await u.sql`select id from sepa_transfer_items`).toHaveLength(1);
  });

  it("auch nach der Rückfrage bucht keine Regel ohne Klick", async () => {
    await regel();
    const id = await bezahlt();
    const umsatz = await abbuchung(id);
    await antworte(umsatz, id, false);
    expect((await u.m.bank.automatischZuordnen()).gebucht).toBe(0);
    expect((await inDerListe(umsatz)).bestaetigung).not.toBeNull();
  });

  it("wartet nicht auf einen Beleg, zu dem sie nicht gehört oder der abgelegt ist", async () => {
    const id = await bezahlt();
    const umsatz = await abbuchung(id);
    await expect(antworte(umsatz, crypto.randomUUID(), false)).rejects.toThrow("Lade die Seite neu");
    await u.sql`update documents set abgelegt_am = now(), abgelegt_grund = 'Test' where id = ${id}`;
    expect((await inDerListe(umsatz)).hint).toBe("belegFehlt");
    await direkt(umsatz);
  });

  it("die Zahlung eines stornierten Belegs zählt für den neu erfassten, wenn sie ihm zugeordnet ist", async () => {
    const alt = await bezahlt();
    await u.m.documents.bookDocument(actor, alt);
    const { cancelDocument } = await import("../belege/cancellation.ts");
    await cancelDocument(actor, alt, { reason: "Falscher Lieferant", allocationIds: [] }, "2026-09-16");
    const neu = await offenerBeleg();
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: neu, abbuchung: false, iban: LIEFERANT_IBAN });
    await u.m.documents.bookDocument(actor, neu);
    expect((await stand(neu))?.unterwegs).toBe(11_900);
    const umsatz = await abbuchung(alt);
    await u.m.bank.allocate(actor, { kind: "document", transactionId: umsatz, documentId: neu, amount: -11_900 });
    expect(await u.m.bank.openAmount(neu)).toBe(0);
    expect(await stand(neu)).toBeNull();
  });
});
