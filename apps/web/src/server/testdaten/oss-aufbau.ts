import type { OutgoingTaxDetails, TaxTreatment } from "@haben/core";
import type postgres from "postgres";
import { leeren } from "../test-db.ts";

/* Firma, Kundin, Rechnung und Bankumsatz für die Tests des One-Stop-Shop mit Postgres */

export const HEUTE = "2026-12-29";
const ACTOR = "oss";

export type Angaben = {
  netto?: number;
  tag?: string;
  land?: string;
  satz?: number;
  treatment?: TaxTreatment;
  euConsumer?: OutgoingTaxDetails["euConsumer"];
};

export async function ossAufbau(sql: postgres.Sql) {
  const rechnungen = await import("../modules/rechnungen/index.ts");
  const kontakte = await import("../modules/stammdaten/index.ts");
  const bank = await import("../modules/bank/index.ts");
  const oss = await import("../modules/oss/index.ts");
  const { kleinunternehmerStand } = await import("../modules/auswertungen/index.ts");

  /** Leere Firma, ohne Wechsel und Anmeldung */
  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist") {
    await leeren(
      sql,
    )`truncate openbuch_oss_wechsel, openbuch_oss_registrierungen, openbuch_oss_meldungen, openbuch_oss_meldung_ruecknahmen, openbuch_oss_einnahmen,
      openbuch_oss_bareinnahmen, cash_entries, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries, invoice_lines,
      invoices, invoice_number_counters, contact_versions, contacts, recurring_invoices, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', ${versteuerung}, ${kontenrahmen})`;
  }

  const kunde = async (land = "FR", plz = "69002", ustId = "") =>
    (
      await kontakte.createContact(ACTOR, {
        kundennummer: "",
        name: "Camille Beispiel",
        strasse: "Rue Exemple 4",
        plz,
        ort: "Lyon",
        land,
        email: "camille@example.com",
        ustId,
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;

  const entwurf = async (
    contactId: string,
    { netto = 10_000, tag = "2026-08-10", land = "FR", satz = 2000, treatment = "oss_ware", euConsumer }: Angaben = {},
  ) =>
    (
      await rechnungen.createDraft(ACTOR, {
        contactId,
        issueDate: tag,
        serviceFrom: tag,
        serviceTo: tag,
        paymentTermDays: 14,
        format: "zugferd" as const,
        note: "",
        taxTreatment: treatment,
        taxDetails: {
          exemption: null,
          ancillary: null,
          foreignPlace: treatment === "regulaer" ? null : { country: land, noForeignVat: treatment === "eu_sonstige" },
          assetDisposal: false,
          ...(euConsumer ? { euConsumer } : {}),
        },
        lines: [{ description: "Kaffeemühle", quantity: 1000, unit: "Stk." as const, unitPrice: netto, taxRate: satz }],
      })
    ).id;

  const festschreiben = (id: string) => rechnungen.finalizeInvoice(ACTOR, id, kleinunternehmerStand, {});
  const rechnung = async (contactId: string, angaben?: Angaben) => festschreiben(await entwurf(contactId, angaben));

  /** Umsätze am Bankkonto, Datum TT.MM.JJ; zurück kommen ihre IDs in derselben Reihenfolge */
  async function umsaetze(...zeilen: { datum: string; betrag: string; zweck: string }[]): Promise<string[]> {
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const csv = zeilen
      .map(({ datum, betrag, zweck }) =>
        [datum, datum, "Gebucht", "Marktplatz", "Testfirma", zweck, "Eingang", "DE02100100100006820101", betrag, "", "", ""].map((c) => `"${c}"`).join(";"),
      )
      .join("\n");
    await bank.importStatement(ACTOR, { bytes: new TextEncoder().encode(`${kopf}${csv}\n`), filename: "umsaetze.csv" }, null);
    const alle = await sql<{ id: string; purpose: string }[]>`select id, purpose from bank_transactions`;
    return zeilen.map((z) => alle.find((u) => u.purpose.includes(z.zweck))!.id);
  }

  const buche = (transactionId: string, amount: number, kategorie: object) =>
    bank.allocate(ACTOR, { kind: "kategorie", transactionId, amount, kategorie: { kategorie: "oss_ware", steuersatz: 2100, ...kategorie } } as never);

  const vermerken = async (quartal: { jahr: number; quartal: number }, abgegebenAm: string, heute = HEUTE) =>
    oss.vermerkeOssMeldung(ACTOR, quartal, { abgegebenAm, kennung: (await oss.ossMeldung(quartal, heute))!.kennung }, heute);

  return { firma, kunde, entwurf, festschreiben, rechnung, umsaetze, buche, vermerken };
}
