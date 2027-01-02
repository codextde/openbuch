import { lea } from "./laden.ts";

/** Eine festgeschriebene Rechnung über 119 € brutto zu 19 % */
export async function rechnung(): Promise<string> {
  const stammdaten = await import("../../stammdaten/index.ts");
  const rechnungen = await import("../../rechnungen/index.ts");
  const { kleinunternehmerStand } = await import("../../auswertungen/test-umsatz-stand.ts");
  const kontakt = await stammdaten.createContact(lea.id, {
    kundennummer: "10001",
    name: "Gasthof Muster",
    strasse: "Am Markt 2",
    plz: "12345",
    ort: "Musterstadt",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  });
  const entwurf = await rechnungen.createDraft(lea.id, {
    contactId: kontakt.id,
    issueDate: "2027-01-02",
    serviceFrom: "2027-01-02",
    serviceTo: null,
    paymentTermDays: 14,
    format: "zugferd",
    note: "",
    lines: [{ description: "Brote für das Fest", quantity: 1000, unit: "Psch.", unitPrice: 100_00, taxRate: 1900 }],
  });
  await rechnungen.finalizeInvoice(lea.id, entwurf.id, kleinunternehmerStand);
  return entwurf.id;
}
