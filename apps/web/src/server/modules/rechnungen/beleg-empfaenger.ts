import { mitEmpfaenger, plzProblem, type BelegEmpfaenger, type Personenname } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { rechnungsVorgabe } from "../../../lib/empfaenger.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { belegEmpfaenger, belegKontakte } from "../../db/openbuch/kontakte.ts";
import { UserError } from "../../errors.ts";
import { contactRoleProblem, glnSchema, heutigerKontaktVon, laufkundschaftId, type Contact, gleicherKontakt } from "../stammdaten/index.ts";

/*
 * Empfänger eines Belegs, der vom Kontakt abweicht: eine weitere Rechnungsanschrift des Kunden oder ein Einmalkunde, der als
 * „Laufkundschaft“ zählt. Solange der Beleg ein Entwurf ist, steht er neben ihm; mit dem Festschreiben geht er in den
 * Käuferstand ein. Alle lesen den Kunden eines Belegs über kontaktZumBeleg und sehen so den Empfänger statt der Stammdaten.
 */

/** Straße und Ort dürfen im Entwurf fehlen; was der Beleg davon braucht, prüft das Festschreiben (§ 14 Abs. 4 UStG, § 33 UStDV) */
export const empfaengerSchema = z
  .object({
    name: z.string().trim().min(1, "Name des Empfängers fehlt").max(200),
    adresszusatz: z.string().trim().max(100).default(""),
    strasse: z.string().trim().max(200).default(""),
    plz: z.string().trim().max(10).default(""),
    ort: z.string().trim().max(100).default(""),
    land: z
      .string()
      .trim()
      .regex(/^[A-Z]{2}$/, "Ländercode wie DE"),
    email: z.union([z.literal(""), z.email("E-Mail-Adresse des Empfängers ist ungültig")]).default(""),
    ustId: z
      .string()
      .trim()
      .max(20)
      .transform((value) => value.replaceAll(/\s/g, "").toUpperCase())
      .default(""),
    gln: glnSchema.default(""),
  })
  .superRefine(({ land, plz }, ctx) => {
    const problem = plz && plzProblem(land, plz);
    if (problem) ctx.addIssue({ code: "custom", path: ["plz"], message: problem });
  });

/** Feld für die Schemas von Rechnungs- und Angebotsentwurf */
export const empfaengerField = {
  empfaenger: empfaengerSchema
    .nullable()
    .optional()
    .describe(
      "Empfänger statt der Anschrift am Kontakt: weitere Rechnungsanschrift oder Einmalkunde. null: wie am Kontakt, fehlt: unverändert, bei neuem Kunden wie am Kontakt",
    ),
};

export type EmpfaengerEingabe = z.input<typeof empfaengerSchema>;

export type BelegSchluessel = { invoiceId: string } | { quoteId: string };

const bedingung = (beleg: BelegSchluessel) =>
  "invoiceId" in beleg ? eq(belegEmpfaenger.invoiceId, beleg.invoiceId) : eq(belegEmpfaenger.quoteId, beleg.quoteId);

export async function empfaengerVon(beleg: BelegSchluessel, q: Db | Tx = db): Promise<BelegEmpfaenger | null> {
  const [zeile] = await q.select({ empfaenger: belegEmpfaenger.empfaenger }).from(belegEmpfaenger).where(bedingung(beleg));
  return zeile?.empfaenger ?? null;
}

/** Speichert den Empfänger am Entwurf; `undefined` lässt ihn stehen, `null` nimmt ihn weg */
export async function empfaengerSpeichern(tx: Tx, beleg: BelegSchluessel, eingabe: EmpfaengerEingabe | null | undefined): Promise<void> {
  if (eingabe === undefined) return;
  if (eingabe === null) {
    await tx.delete(belegEmpfaenger).where(bedingung(beleg));
    return;
  }
  const empfaenger = empfaengerSchema.parse(eingabe);
  if (JSON.stringify(await empfaengerVon(beleg, tx)) === JSON.stringify(empfaenger)) return;
  await tx
    .insert(belegEmpfaenger)
    .values({ ...beleg, empfaenger })
    .onConflictDoUpdate({ target: "invoiceId" in beleg ? belegEmpfaenger.invoiceId : belegEmpfaenger.quoteId, set: { empfaenger } });
}

/** Beim Ändern eines Entwurfs: Zu einem anderen Kunden gehört der bisherige Empfänger nicht mehr */
export const empfaengerAendern = (tx: Tx, beleg: BelegSchluessel, eingabe: EmpfaengerEingabe | null | undefined, andererKunde: boolean) =>
  empfaengerSpeichern(tx, beleg, eingabe === undefined && andererKunde ? null : eingabe);

/**
 * Empfänger eines neuen Entwurfs, solange die Eingabe keinen nennt: aus einem anderen Beleg (Angebot, Rechnung) derselbe,
 * sonst die Rechnungsanschrift, die am Kontakt als Vorgabe steht
 */
export async function empfaengerErben(
  tx: Tx,
  eingabe: EmpfaengerEingabe | null | undefined,
  contactId: string | null,
  { quoteId, invoiceId }: { quoteId?: string | null | undefined; invoiceId?: string | null | undefined } = {},
): Promise<EmpfaengerEingabe | null> {
  if (eingabe !== undefined) return eingabe;
  const { invoices, quotes } = schema;
  if (invoiceId) {
    const [quelle] = await tx.select({ contactId: invoices.contactId }).from(invoices).where(eq(invoices.id, invoiceId));
    return quelle && (await gleicherKontakt(quelle.contactId, contactId, tx)) ? empfaengerVon({ invoiceId }, tx) : null;
  }
  if (quoteId) {
    const [quelle] = await tx.select({ contactId: quotes.contactId }).from(quotes).where(eq(quotes.id, quoteId));
    if (quelle && (await gleicherKontakt(quelle.contactId, contactId, tx))) return empfaengerVon({ quoteId }, tx);
  }
  if (!contactId) return null;
  const { contacts } = schema;
  const [contact] = await tx.select({ anschriften: contacts.lieferanschriften }).from(contacts).where(eq(contacts.id, contactId));
  return rechnungsVorgabe(contact?.anschriften);
}

/** Kontakt, wie ihn der Beleg nennt: mit Name in Teilen und GLN, bei eigenem Empfänger mit dessen Anschrift */
export type Belegkontakt = Contact & {
  person?: Personenname | null;
  gln?: string;
  steuernummer?: string;
  systemkontakt?: "laufkundschaft" | null;
  eigenerEmpfaenger?: true;
};

export function wirksamerKontakt<C extends Contact & { person?: Personenname | null; gln?: string }>(
  contact: C,
  empfaenger: BelegEmpfaenger | null | undefined,
): C & Belegkontakt {
  if (!empfaenger) return contact;
  // Anrede und Name in Teilen gehören zum Kontakt, nicht zu einem anderen Empfänger
  const gleicherName = empfaenger.name === contact.name;
  return {
    ...mitEmpfaenger(contact, empfaenger),
    gln: empfaenger.gln ?? "",
    ...(gleicherName ? {} : { person: null, anrede: "" }),
    eigenerEmpfaenger: true,
  };
}

/** Kunde eines Belegs; bei einem festgeschriebenen der, zu dem er heute gehört (nach dem Speichern oder Zusammenführen) */
export async function kontaktZumBeleg(beleg: { contactId: string | null } & BelegSchluessel, q: Db | Tx = db): Promise<Belegkontakt | null> {
  if (!beleg.contactId) return null;
  const id = "invoiceId" in beleg ? beleg.invoiceId : beleg.quoteId;
  const [gespeichert] = await q.select({ contactId: belegKontakte.contactId }).from(belegKontakte).where(eq(belegKontakte.id, id));
  const contact = await heutigerKontaktVon(gespeichert?.contactId ?? beleg.contactId, q);
  return contact && wirksamerKontakt(contact, gespeichert ? null : await empfaengerVon(beleg, q));
}

/**
 * „Als Kontakt speichern“ an einem festgeschriebenen Beleg an die Laufkundschaft: Er zählt ab jetzt für den neuen Kontakt.
 * Der Beleg selbst bleibt, wie er ausgestellt wurde (§ 146 Abs. 4 AO).
 */
export async function belegKontaktZuordnen(actor: string, beleg: BelegSchluessel, contactId: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const tabelle = "invoiceId" in beleg ? schema.invoices : schema.quotes;
    const id = "invoiceId" in beleg ? beleg.invoiceId : beleg.quoteId;
    const [zeile] = await tx.select({ contactId: tabelle.contactId, status: tabelle.status }).from(tabelle).where(eq(tabelle.id, id)).for("key share");
    if (!zeile) throw new UserError("Beleg nicht gefunden.");
    if (zeile.contactId !== (await laufkundschaftId(tx))) throw new UserError("Der Beleg gehört schon zu einem Kontakt.");
    if (zeile.status === "draft") throw new UserError("Wähle den Kontakt im Entwurf.");
    const problem = await contactRoleProblem(tx, contactId, "kunde");
    if (problem) throw new UserError(problem);
    const werte = { tabelle: "invoiceId" in beleg ? ("invoices" as const) : ("quotes" as const), contactId };
    await tx
      .insert(belegKontakte)
      .values({ id, ...werte })
      .onConflictDoUpdate({ target: belegKontakte.id, set: werte });
  });
}
