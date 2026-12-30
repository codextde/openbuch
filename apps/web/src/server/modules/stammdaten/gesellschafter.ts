import { type Cents, type GesellschafterRolle, inCents, isKommanditgesellschaft, isPersonengesellschaft, type Rechtsform } from "@haben/core";
import { and, asc, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { partnerContributions, partnerDetails } from "../../db/openbuch/gesellschafter.ts";
import { UserError } from "../../errors.ts";
import { today } from "../../today.ts";
import { loadCompany } from "./company.ts";
import { gbrPartnerNumberSchema, listGbrPartners } from "./gbr.ts";

/** Stammdaten der Gesellschafter einer Personengesellschaft: Rolle, Person, Steuerdaten, vereinbarte Einlage und Haftsumme */

const datum = z.iso.date("Das Datum ist ungültig.").nullable();
const text = (max: number) => z.string().trim().max(max);

export const gesellschafterSchema = z.object({
  number: gbrPartnerNumberSchema,
  name: text(200).min(1, "Name fehlt."),
  role: z.enum(["vollhafter", "teilhafter"]),
  person: z.enum(["natuerlich", "gesellschaft", "koerperschaft"]),
  street: text(200),
  postalCode: text(10),
  city: text(100),
  country: z.string().regex(/^[A-Z]{2}$/, "Land als Kürzel mit zwei Buchstaben, z. B. DE."),
  taxNumber: text(20),
  taxOffice: text(100),
  taxId: z
    .string()
    .trim()
    .regex(/^(\d{11})?$/, "Die IdNr. hat 11 Ziffern."),
  birthDate: datum,
  enteredOn: datum,
  leftOn: datum,
  receivesNotices: z.boolean(),
  /** Neuer Gesellschafter: Die Nummer muss frei sein */
  neu: z.boolean().optional(),
});
export type GesellschafterEingabe = z.input<typeof gesellschafterSchema>;

export const vereinbarteEinlageSchema = z.object({
  partnerNumber: gbrPartnerNumberSchema,
  validFrom: z.iso.date("Das Datum ist ungültig."),
  agreed: inCents(z.number().int().min(0, "Der Betrag darf nicht negativ sein.").max(100_000_000_000)),
  /** Haftsumme laut Handelsregister, nur beim Kommanditisten */
  liability: inCents(z.number().int().min(0).max(100_000_000_000)).nullable(),
});

const OHNE_DETAILS = {
  role: "vollhafter",
  person: "natuerlich",
  street: "",
  postalCode: "",
  city: "",
  country: "DE",
  taxNumber: "",
  taxOffice: "",
  taxId: "",
  birthDate: null,
  enteredOn: null,
  leftOn: null,
  receivesNotices: false,
} as const satisfies Omit<typeof partnerDetails.$inferSelect, "partnerNumber" | "updatedAt">;

/** Zur Auswahl an einer Buchung; null außerhalb einer Personengesellschaft */
export const gbrPartnerAuswahl = async (rechtsform: Rechtsform) => (isPersonengesellschaft(rechtsform) ? listGbrPartners() : null);

/** Alle Gesellschafter mit Stammdaten und ihren vereinbarten Einlagen, die jüngste zuletzt */
export async function gesellschafterListe(q: Db | Tx = db) {
  const [partner, details, einlagen] = await Promise.all([
    listGbrPartners(q),
    q.select().from(partnerDetails),
    q.select().from(partnerContributions).orderBy(asc(partnerContributions.partnerNumber), asc(partnerContributions.validFrom)),
  ]);
  const je = new Map(details.map(({ partnerNumber, updatedAt: _, ...rest }) => [partnerNumber, rest]));
  return partner.map((p) => ({
    ...p,
    ...(je.get(p.number) ?? OHNE_DETAILS),
    einlagen: einlagen.filter((e) => e.partnerNumber === p.number).map(({ id, validFrom, agreed, liability }) => ({ id, validFrom, agreed, liability })),
  }));
}
export type Gesellschafter = Awaited<ReturnType<typeof gesellschafterListe>>[number];

/** Rolle je Beteiligtennummer; ohne Angabe persönlich haftend */
export async function gesellschafterRolle(q: Db | Tx, number: number): Promise<GesellschafterRolle> {
  const [row] = await q.select({ role: partnerDetails.role }).from(partnerDetails).where(eq(partnerDetails.partnerNumber, number));
  return row?.role ?? "vollhafter";
}

/** Vereinbarte Einlage und Haftsumme an einem Tag; ohne Eintrag bis dahin 0 */
export function einlageAm(gesellschafter: Pick<Gesellschafter, "einlagen">, tag: string): { agreed: Cents; liability: Cents | null } {
  const eintrag = gesellschafter.einlagen.filter((e) => e.validFrom <= tag).at(-1);
  return { agreed: eintrag?.agreed ?? 0, liability: eintrag?.liability ?? null };
}

async function assertPersonengesellschaft(tx: Tx): Promise<Rechtsform> {
  const { rechtsform } = await loadCompany(tx);
  if (!isPersonengesellschaft(rechtsform)) throw new UserError("Gesellschafter mit Kapitalkonten gibt es nur in einer Personengesellschaft.");
  return rechtsform;
}

function rollePruefen(rechtsform: Rechtsform, { role, person, leftOn }: Pick<GesellschafterEingabe, "role" | "person" | "leftOn">): void {
  if (role === "teilhafter" && leftOn === null && !isKommanditgesellschaft(rechtsform))
    throw new UserError("Kommanditisten gibt es nur in einer KG oder GmbH & Co. KG.", { felder: ["role"] });
  // § 1 Abs. 1 Satz 3 PartGG
  if (rechtsform === "partg" && person !== "natuerlich")
    throw new UserError("Partner einer Partnerschaft können nur natürliche Personen sein (§ 1 Abs. 1 PartGG).", { felder: ["person"] });
}

/** Ob Buchungen des Gesellschafters auf Kapital- oder Privatkonten liegen; dann steht seine Rolle fest, die Konten hängen daran */
async function hatBuchungen(tx: Tx, number: number): Promise<boolean> {
  const e = schema.journalEntries;
  const a = schema.gbrAssignments;
  const [buchung] = await tx.select({ id: e.id }).from(e).where(eq(e.gbrPartnerNumber, number)).limit(1);
  if (buchung) return true;
  const [zuordnung] = await tx.select({ id: a.id }).from(a).where(eq(a.partnerNumber, number)).limit(1);
  return zuordnung !== undefined;
}

export async function gesellschafterSpeichern(actor: string, input: GesellschafterEingabe): Promise<void> {
  const parsed = gesellschafterSchema.safeParse(input);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? "Angaben ungültig.");
  const { number, name, neu, ...details } = parsed.data;
  if (details.enteredOn && details.leftOn && details.leftOn < details.enteredOn)
    throw new UserError("Der Austritt liegt vor dem Eintritt.", { felder: ["leftOn"] });
  const p = schema.gbrPartners;
  await withActor(actor, async (tx) => {
    rollePruefen(await assertPersonengesellschaft(tx), details);
    const angelegt = await tx.insert(p).values({ id: number, name }).onConflictDoNothing().returning({ id: p.id });
    if (neu && angelegt.length === 0) throw new UserError(`Die Nummer ${number} ist schon vergeben.`, { felder: ["number"] });
    if (angelegt.length === 0) {
      await tx
        .update(p)
        .set({ name })
        .where(and(eq(p.id, number), ne(p.name, name)));
      if ((await gesellschafterRolle(tx, number)) !== details.role && (await hatBuchungen(tx, number)))
        throw new UserError(
          "Für diesen Gesellschafter gibt es schon Buchungen auf den Konten seiner Rolle. Lege ihn mit einer neuen Nummer an und buche sein Kapital um.",
          { felder: ["role"] },
        );
    }
    // Nur eine Person bekommt die Bescheide (§ 183 AO): Die neue löst die bisherige ab
    if (details.receivesNotices)
      await tx
        .update(partnerDetails)
        .set({ receivesNotices: false })
        .where(and(eq(partnerDetails.receivesNotices, true), ne(partnerDetails.partnerNumber, number)));
    await tx
      .insert(partnerDetails)
      .values({ partnerNumber: number, ...details })
      .onConflictDoUpdate({ target: partnerDetails.partnerNumber, set: { ...details, updatedAt: sql`now()` } });
  });
}

/** Vereinbarte Einlage ab einem Tag; derselbe Tag ersetzt den Eintrag */
export async function vereinbarteEinlageSpeichern(actor: string, input: z.input<typeof vereinbarteEinlageSchema>): Promise<void> {
  const { partnerNumber, validFrom, agreed, liability } = vereinbarteEinlageSchema.parse(input);
  const t = partnerContributions;
  await withActor(actor, async (tx) => {
    await assertPersonengesellschaft(tx);
    if (liability !== null && (await gesellschafterRolle(tx, partnerNumber)) !== "teilhafter")
      throw new UserError("Eine Haftsumme hat nur ein Kommanditist (§ 171 Abs. 1 HGB).", { felder: ["liability"] });
    await tx
      .insert(t)
      .values({ partnerNumber, validFrom, agreed, liability })
      .onConflictDoUpdate({ target: [t.partnerNumber, t.validFrom], set: { agreed, liability } });
  });
}

export async function vereinbarteEinlageLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.delete(partnerContributions).where(eq(partnerContributions.id, id));
  });
}

/** Außerhalb der KG gibt es keine Kommanditisten; ein Wechsel der Rechtsform darf keinen zurücklassen, der noch beteiligt ist */
export async function kommanditistenPruefen(tx: Tx, rechtsform: Rechtsform): Promise<void> {
  if (!isPersonengesellschaft(rechtsform) || isKommanditgesellschaft(rechtsform)) return;
  const [kommanditist] = await tx
    .select({ name: schema.gbrPartners.name })
    .from(partnerDetails)
    .innerJoin(schema.gbrPartners, eq(schema.gbrPartners.id, partnerDetails.partnerNumber))
    .where(and(eq(partnerDetails.role, "teilhafter"), or(isNull(partnerDetails.leftOn), gte(partnerDetails.leftOn, today()))))
    .limit(1);
  if (kommanditist)
    throw new UserError(
      `Rechtsform: ${kommanditist.name} ist Kommanditist. Kommanditisten gibt es nur in einer KG oder GmbH & Co. KG. Ist er ausgeschieden, trag zuerst seinen Austritt ein.`,
    );
}
