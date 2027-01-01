import type postgres from "postgres";
import { kleinunternehmerStand } from "../../auswertungen/test-umsatz-stand.ts";
import { mitKontierung } from "../../belege/test-kontierung.ts";

/* Firma, Rechnung und Belege für die Tests der Übertragung an DATEV */

export const ACTOR = "inhaber";
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 0xff, 0xd9];
/** Kein lesbares Bild: lässt sich nicht in ein PDF umwandeln */
export const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 0, 0, 0, 0]);
export const jpeg = (nr: number) => new Uint8Array([...JPEG, nr]);

export async function legeFirmaAn(sql: postgres.Sql): Promise<void> {
  await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, datev_berater_nr, datev_mandant_nr)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03', '29098', '55003')`;
  await sql`insert into "user" (id, name, email, role) values (${ACTOR}, 'Max Mustermann', 'max@example.com', 'inhaber') on conflict do nothing`;
}

export async function legeBelegAn(bytes: Uint8Array, filename: string, supplierName: string, documentDate: string, buchen = true): Promise<string> {
  const documents = await import("../../belege/documents.ts");
  const { id } = await documents.uploadDocument(ACTOR, { bytes, filename });
  const angaben = { supplierName, supplierUstId: "", invoiceNumber: `RE-${documentDate}`, documentDate, dueDate: null, note: "" };
  const betrag = { category: "telefon", payment: "bank", amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }] } as const;
  await documents.updateDocument(ACTOR, id, mitKontierung({ ...angaben, ...betrag, amounts: [...betrag.amounts] }));
  if (buchen) await documents.bookDocument(ACTOR, id);
  return id;
}

export async function legeRechnungAn(issueDate: string): Promise<string> {
  const invoices = await import("../../rechnungen/index.ts");
  const contacts = await import("../../stammdaten/contacts.ts");
  const kunde = await contacts.createContact(ACTOR, {
    ...{ kundennummer: "", name: "Nord & Süd GmbH", strasse: "Kai 5", plz: "20457", ort: "Hamburg", land: "DE" },
    ...{ email: "", ustId: "", iban: "", leitwegId: "", defaultFormat: null },
  });
  const entwurf = await invoices.createDraft(ACTOR, {
    ...{ contactId: kunde.id, issueDate, serviceFrom: issueDate, serviceTo: issueDate, paymentTermDays: 14, format: "zugferd", note: "" },
    taxTreatment: "regulaer",
    lines: [{ description: "Beratung", quantity: 1000, unit: "Std.", unitPrice: 500_00, taxRate: 1900 }],
  });
  return (await invoices.finalizeInvoice(ACTOR, entwurf.id, kleinunternehmerStand)).id;
}
