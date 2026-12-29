import { addDays } from "@haben/core";
import type postgres from "postgres";
import { FalscheAnbieter, MOLLIE_KEY, PAYPAL_ZUGANG, STRIPE_KEY, STRIPE_SECRET } from "../../test-zahlungsanbieter.ts";
import { leeren, setupTestDb } from "../../test-db.ts";
import { today } from "../../today.ts";
import type { UmsatzStand } from "../rechnungen/index.ts";
import { ACTOR, grundlage, portalModule, tokenAus } from "./test-portal.ts";

/* Gemeinsame Grundlage der Tests an der Online-Zahlung: nachgebaute Anbieter, eine festgeschriebene Rechnung und ihr Kundenlink */

export const ADRESSE = "https://kunden.example";

const ZUGAENGE = {
  stripe: { apiKey: STRIPE_KEY, webhookSecret: STRIPE_SECRET },
  mollie: { apiKey: MOLLIE_KEY },
  paypal: PAYPAL_ZUGANG,
} as const;

/** Die Testfirma ist kein Kleinunternehmer, das Festschreiben fragt nicht danach */
const ohneUmsatzStand: UmsatzStand = () => Promise.reject(new Error("nur für Kleinunternehmer"));

export async function onlineUmgebung() {
  const sql: postgres.Sql = await setupTestDb();
  const m = {
    ...(await portalModule()),
    online: await import("../online-zahlung/index.ts"),
    psp: await import("../zahlungsdienstleister/index.ts"),
    bank: await import("../bank/index.ts"),
  };
  const e = (await import("../../env.ts")).env();
  const falsch = await new FalscheAnbieter().start();
  e.STRIPE_API_URL = falsch.url;
  e.MOLLIE_API_URL = falsch.url;
  e.PAYPAL_API_URL = falsch.url;

  const zuruecksetzen = async () => {
    falsch.zahlungen.clear();
    falsch.anfragen.length = 0;
    falsch.verboten.clear();
    falsch.stoerung = null;
    await leeren(sql)`truncate openbuch_payment_requests, openbuch_invoice_payment_options, openbuch_payment_providers, openbuch_payment_settings,
      openbuch_portal_attempts, openbuch_document_link_events, openbuch_document_links, openbuch_portal_settings, installment_plans, mail_log, mail_settings, psp_connections,
      import_movements, import_sources, allocations, dunnings, dunning_holds, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
  };

  const verbinden = (provider: keyof typeof ZUGAENGE = "stripe") => m.online.speichereZugang(ACTOR, { provider, eingabe: ZUGAENGE[provider] });

  const rechnung = async (contactId: string, mehr: Record<string, unknown> = {}, brutto = 119_000) => {
    const draft = await m.rechnungen.createDraft(ACTOR, {
      contactId,
      issueDate: today(),
      serviceFrom: today(),
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Küche streichen", quantity: 1000, unit: "Psch.", unitPrice: Math.round(brutto / 1.19), taxRate: 1900 }],
      ...mehr,
    });
    return m.rechnungen.finalizeInvoice(ACTOR, draft.id, ohneUmsatzStand);
  };

  /** Firma, Portal, Kunde, Rechnung und Link; `provider` verbindet den Anbieter */
  const anfang = async ({ provider = "stripe" as keyof typeof ZUGAENGE | null, mehr = {} as Record<string, unknown>, brutto = 119_000 } = {}) => {
    const contact = await grundlage(sql, m);
    await m.links.savePortalSettings(ACTOR, { active: true, baseUrl: ADRESSE, linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
    if (provider) await verbinden(provider);
    const invoice = await rechnung(contact.id, mehr, brutto);
    const link = await m.links.createLink(ACTOR, { kind: "rechnung", id: invoice.id });
    return { contact, invoice, token: tokenAus(link.url), linkId: link.id };
  };

  /** Der Kunde klickt auf „bezahlen“; `offen` ist, was seine Seite insgesamt als offen zeigte */
  const beginnen = (
    { invoice, linkId }: { invoice: { id: string }; linkId: string },
    { provider = "stripe", betrag = 119_000, offen = betrag }: { provider?: keyof typeof ZUGAENGE; betrag?: number; offen?: number } = {},
  ) => m.online.beginneZahlung({ linkId, invoiceId: invoice.id, provider, betrag, offen });

  /** Umsätze desselben Kontos abrufen, wie in den Einstellungen verbunden */
  const abrufVerbinden = (provider: "stripe" | "paypal" = "stripe") =>
    m.psp.speichereVerbindung(ACTOR, {
      provider,
      name: provider,
      eingabe: provider === "stripe" ? { apiKey: STRIPE_KEY } : { clientId: PAYPAL_ZUGANG.clientId, clientSecret: PAYPAL_ZUGANG.clientSecret },
      fetchFrom: addDays(today(), -5),
    });

  /** Der Kunde überweist einen Teil: Umsatz auf dem Bankkonto, von Hand zugeordnet */
  const ueberweisen = async (invoiceId: string, amount: number) => {
    const [konto] = await sql`insert into bank_accounts (name, iban, purpose) values ('Bank', 'DE02120300000000202051', 'geschaeft') returning id`;
    const [abruf] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto!.id}, 'umsatz.csv', ${"a".repeat(64)}, 'swan', 1, 0) returning id`;
    const [umsatz] = await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, dedup_hash)
      values (${konto!.id}, ${abruf!.id}, ${today()}, ${amount}, 'Erika Beispiel', 'teil') returning id`;
    await m.bank.allocate(ACTOR, { kind: "invoice", transactionId: umsatz!.id as string, invoiceId, amount });
    return umsatz!.id as string;
  };

  const ende = async () => {
    await falsch.stop();
    await sql.end();
  };

  return { sql, m, e, falsch, zuruecksetzen, verbinden, rechnung, anfang, beginnen, abrufVerbinden, ueberweisen, ende };
}

export type OnlineUmgebung = Awaited<ReturnType<typeof onlineUmgebung>>;
