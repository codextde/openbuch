import type postgres from "postgres";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";

const actor = "test-user";

const kopf = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"`;
const umsatz = (tag: string, zweck: string, betrag: string) =>
  [tag, tag, "Gebucht", "Nordwerk", "Nordwerk", zweck, betrag.startsWith("-") ? "Ausgang" : "Eingang", "", betrag, "", "", ""].map((c) => `"${c}"`).join(";");
const dkbCsv = (zeilen: string[]) =>
  new TextEncoder().encode(
    `\uFEFF"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Kontostand vom 01.07.2026:";"10.000,00 €"\n""\n${[kopf, ...zeilen].join("\n")}\n`,
  );

/** Rechnung im März über Leistungen im Februar, bezahlt im Mai; Beleg im April für Juni, bezahlt im Juni */
export async function rechnungUndBeleg(
  sql: postgres.Sql,
  rechtsform: "einzelunternehmen" | "gmbh",
  kontenrahmen: "SKR03" | "SKR04",
  versteuerung: "ist" | "soll",
) {
  const bank = await import("../bank/index.ts");
  const rechnungen = await import("../rechnungen/index.ts");
  const contacts = await import("../stammdaten/contacts.ts");
  const documents = await import("../belege/documents.ts");
  await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, rechtsform)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
            'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen}, ${rechtsform})`;
  const kontakt = await contacts.createContact(actor, {
    kundennummer: "",
    name: "Nordwerk",
    strasse: "Hafenstraße 5",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  });
  const entwurf = await rechnungen.createDraft(actor, {
    contactId: kontakt.id,
    issueDate: "2026-03-05",
    serviceFrom: "2026-02-01",
    serviceTo: "2026-02-28",
    paymentTermDays: 14,
    format: "zugferd",
    note: "",
    lines: [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
  });
  const rechnung = await rechnungen.finalizeInvoice(actor, entwurf.id, kleinunternehmerStand);
  const { id: belegId } = await documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9]), filename: "beleg.jpg" });
  await documents.updateDocument(
    actor,
    belegId,
    mitKontierung({
      supplierName: "Hafenwerft",
      supplierUstId: "",
      invoiceNumber: "B-1",
      documentDate: "2026-04-10",
      dueDate: null,
      category: "software",
      payment: "bank",
      note: "",
      amounts: [{ taxRate: 1900, net: 20_000, tax: 3_800 }],
    }),
  );
  await documents.bookDocument(actor, belegId);
  await bank.importStatement(
    actor,
    { bytes: dkbCsv([umsatz("04.05.26", "Rechnung", "1.190,00"), umsatz("08.06.26", "Beleg", "-238,00")]), filename: "u.csv" },
    null,
  );
  const [ein] = await sql<{ id: string }[]>`select id from bank_transactions where amount > 0`;
  const [aus] = await sql<{ id: string }[]>`select id from bank_transactions where amount < 0`;
  await bank.allocate(actor, { kind: "invoice", transactionId: ein!.id, invoiceId: rechnung.id, amount: 119_000 });
  await bank.allocate(actor, { kind: "document", transactionId: aus!.id, documentId: belegId, amount: -23_800 });
  return { belegId, rechnungId: rechnung.id };
}
