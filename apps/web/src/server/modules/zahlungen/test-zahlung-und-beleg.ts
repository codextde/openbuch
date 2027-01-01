import { datumText } from "@haben/core";
import { expect } from "vitest";
import { today } from "../../today.ts";
import { actor, LIEFERANT_IBAN, type vorabUmgebung } from "./test-vorab.ts";

/** Schritte und Prüfungen rund um einen Beleg und seine Abbuchung */
export function zahlungUndBeleg(u: ReturnType<typeof vorabUmgebung>) {
  const { offenerBeleg } = u;

  const regel = async () => {
    const { regelSchema, speichereRegel } = u.m.bank;
    const angaben = { name: "Büro", richtung: "ausgang", gegenpartei: "Büro GmbH", art: "kategorie", kategorie: "buero", steuersatz: 0, automatisch: true };
    await speichereRegel(actor, regelSchema.parse(angaben));
  };
  const saldo = async (konto: string) => {
    const [z] = await u.sql<{ summe: number }[]>`select coalesce(sum(debit - credit), 0)::int as summe from journal_lines where account = ${konto}`;
    return z!.summe;
  };
  const inDerListe = async (id: string) => {
    return (await u.m.bank.umsatzauswahl(await u.m.bank.listAccounts(), "alle", "", { feld: "datum", richtung: "ab" })).find((z) => z.id === id)!;
  };
  /** Mit IBAN und Rechnungsnummer am Beleg, nicht über OpenBuch bezahlt */
  const beleg = async (teil: object = {}, betrag = 11_900) => {
    const id = await offenerBeleg(betrag, teil);
    await u.m.bank.setzeZahlungsangaben(actor, { documentId: id, abbuchung: false, iban: LIEFERANT_IBAN });
    return id;
  };
  const buchen = async (id: string) => {
    await u.m.documents.bookDocument(actor, id);
    await u.m.bank.vorabZahlungZuordnen(id);
  };
  const alsKategorie = (transactionId: string, amount = -11_900) =>
    u.m.bank.allocate(actor, { kind: "kategorie", transactionId, amount, kategorie: { kategorie: "buero", steuersatz: 0 } });
  const antworte = (transactionId: string, documentIds: string[], gehoert: boolean) =>
    u.m.bank.beantworteZahlung(actor, { transactionId, documentIds, gehoert });
  const gebuchteZahlungen = async (id: string) => ((await u.m.bank.abbuchungenZuBelegen([id])).get(id) ?? []).filter((a) => a.gebuchtAls !== null);
  const dateien = async () => (await u.sql`select id from sepa_transfer_items`).length;
  const heute = datumText(today());

  /** Ein Beleg über 119,00 €, eine Zahlung: 100,00 € Ausgabe, nichts offen */
  const einmalGezahlt = async (id: string) => {
    expect(await saldo("4930")).toBe(10_000);
    expect(await saldo("1600")).toBe(0);
    expect(await u.m.bank.openAmount(id)).toBe(0);
  };

  return { regel, saldo, inDerListe, beleg, buchen, alsKategorie, antworte, gebuchteZahlungen, dateien, heute, einmalGezahlt };
}
