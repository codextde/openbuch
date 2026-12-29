import { addDays } from "@haben/core";
import type postgres from "postgres";
import { today } from "../../today.ts";

/* Gemeinsame Grundlage der Tests am Kundenportal: Firma, E-Mail-Zugang, ein Kunde und festgeschriebene Belege */

export const ACTOR = "test-user";
export const PLZ = "20457";

export const anfrage = (ip = "203.0.113.7", headers: Record<string, string> = {}) =>
  new Request("https://buch.example/api/k/x/oeffnen", { method: "POST", headers: { "x-forwarded-for": ip, ...headers } });

export async function portalModule() {
  return {
    links: await import("../kundenlinks/index.ts"),
    portal: await import("./index.ts"),
    rechnungen: await import("../rechnungen/index.ts"),
    kontakte: await import("../stammdaten/index.ts"),
    mail: await import("../mail/index.ts"),
  };
}

export type PortalModule = Awaited<ReturnType<typeof portalModule>>;

export async function grundlage(
  sql: postgres.Sql,
  m: PortalModule,
  contact: { plz?: string; email?: string; kundenart?: "privatperson" | "gmbh" | "ungeklaert" } = {},
) {
  await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
    values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
            'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 21)`;
  await m.mail.saveMailSettings(ACTOR, {
    transport: "smtp",
    host: "smtp.example.com",
    port: 465,
    secure: true,
    username: "rechnung@example.com",
    password: "geheim",
    fromAddress: "rechnung@example.com",
    fromName: "",
    replyTo: "",
    reminderTo: "chef@example.com",
    remindersEnabled: true,
    reminderDays: [7, 1],
    pruefwertMail: true,
  });
  await m.links.savePortalSettings(ACTOR, { active: true, baseUrl: "", linkInMails: false, validDays: 90, imprintUrl: "", privacyUrl: "" });
  return m.kontakte.createContact(ACTOR, {
    kundennummer: "10001",
    name: "Erika Beispiel",
    strasse: "Hafenstraße 5",
    plz: contact.plz ?? PLZ,
    ort: "Hamburg",
    land: "DE",
    email: contact.email ?? "erika@example.org",
    kundenart: contact.kundenart ?? "privatperson",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: "zugferd",
  });
}

const zeile = (description: string, unitPrice: number, kind: "optional" | "alternative" | null = null) => ({
  description,
  quantity: 1000,
  unit: "Psch." as const,
  unitPrice,
  taxRate: 1900 as const,
  kind,
});

/** Position 1 mit der Variante 2, dazu die optionale Position 3 */
export async function angebot(m: PortalModule, contactId: string, overrides: Record<string, unknown> = {}) {
  const draft = await m.rechnungen.createQuoteDraft(ACTOR, {
    contactId,
    issueDate: today(),
    validUntil: addDays(today(), 30),
    serviceFrom: null,
    serviceTo: null,
    note: "",
    lines: [zeile("Küche streichen", 100_000), zeile("Küche streichen, Lehmfarbe", 150_000, "alternative"), zeile("Decke streichen", 20_000, "optional")],
    ...overrides,
  });
  return m.rechnungen.finalizeQuote(ACTOR, draft.id);
}

export const tokenAus = (url: string) => url.split("/k/")[1]!;

export const cookie = (cookies: string[]) => new Headers({ cookie: cookies[0]!.split(";")[0]! });
