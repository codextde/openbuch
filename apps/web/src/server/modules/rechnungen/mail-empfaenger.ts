import { empfaengerFuerBeleg, empfaengerStufe, joinEmails, KOMMUNIKATION_ZWECKE, kontaktwege, MAX_EMAIL_RECIPIENTS, type Versandart } from "@haben/core";
import { eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

/** Empfänger des Versands an den Kunden (#912): Kontaktwege, Ansprechpartner und Adresse auf dem Beleg */

/** Adresse des Ansprechpartners am Beleg (#424) */
export function ansprechpartnerEmailOf(buyer: unknown): string {
  return (buyer as { ansprechpartner?: { email?: string } } | null)?.ansprechpartner?.email?.trim() ?? "";
}

/** Empfänger und woher er kommt, damit der Versanddialog die Quelle nennen kann */
export interface Empfaenger {
  /** eine oder mehrere Adressen, durch Komma getrennt; leer, wenn keine da ist */
  to: string;
  /** etwa „aus dem Kontakt (E-Rechnung)“ oder „vom Beleg“; leer, wenn keine Adresse da ist */
  quelle: string;
}

/**
 * Empfänger beim Kunden nach Versandart (#912): die erste Stufe der Kontaktwege, zu der Adressen da sind; die
 * allgemeineren bekommen dann nichts. Beim Angebot geht die Mail zuerst an den Ansprechpartner am Beleg. Ohne Kontakt
 * oder ohne passende Adresse gilt die Adresse auf dem Beleg. Die eines eigenen Empfängers ersetzt alle anderen.
 */
export async function empfaengerMitQuelle(invoice: { buyer: unknown; contactId: string | null }, versand: Versandart = "rechnung"): Promise<Empfaenger> {
  const [contact] = invoice.contactId ? await db.select(kontaktwegeSpalten).from(schema.contacts).where(eq(schema.contacts.id, invoice.contactId)) : [];
  const { to, quelle } = empfaengerAus(invoice.buyer, invoice.contactId ? (contact ?? {}) : null, versand);
  return { to, quelle };
}

export const kontaktwegeSpalten = { kommunikation: schema.contacts.kommunikation, email: schema.contacts.email, telefon: schema.contacts.telefon };

/** Wie `empfaengerMitQuelle` mit den schon geladenen Kontaktwegen, null ohne Kontakt. `zweck`: Stufe der Kontaktwege, aus der sie kommen */
export function empfaengerAus(
  buyer: unknown,
  contact: Parameters<typeof kontaktwege>[0] | null,
  versand: Versandart,
): Empfaenger & { zweck: string | null; vomKontakt: string[] } {
  const ohneKontakt = { zweck: null, vomKontakt: [] };
  const fromInvoice = (buyer as { email?: string } | null)?.email?.trim() ?? "";
  if (fromInvoice && (buyer as { eigenerEmpfaenger?: true }).eigenerEmpfaenger) return { to: fromInvoice, quelle: "vom Beleg", ...ohneKontakt };
  if (versand === "angebot" && ansprechpartnerEmailOf(buyer))
    return { to: ansprechpartnerEmailOf(buyer), quelle: "vom Ansprechpartner am Angebot", ...ohneKontakt };
  if (!contact) return { to: fromInvoice, quelle: fromInvoice ? "vom Beleg" : "", ...ohneKontakt };
  const liste = kontaktwege(contact);
  const stufe = empfaengerStufe(liste, versand);
  const { adressen } = empfaengerFuerBeleg(liste, versand, fromInvoice);
  if (adressen.length === 0) return { to: "", quelle: "", ...ohneKontakt };
  const ziel = stufe ? KOMMUNIKATION_ZWECKE.email[stufe.zweck as keyof typeof KOMMUNIKATION_ZWECKE.email] : null;
  return {
    to: joinEmails(adressen.slice(0, MAX_EMAIL_RECIPIENTS)),
    quelle: ziel ? `aus dem Kontakt (${ziel})` : "vom Beleg",
    zweck: stufe?.zweck ?? null,
    vomKontakt: stufe?.adressen ?? [],
  };
}

/** Nur die Empfängeradressen, für Aufrufe, die keine Quelle brauchen */
export async function customerEmail(invoice: { buyer: unknown; contactId: string | null }, versand: Versandart = "rechnung"): Promise<string> {
  return (await empfaengerMitQuelle(invoice, versand)).to;
}
