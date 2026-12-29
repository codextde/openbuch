import { type Belegbedingung, PRICE_MODES, type PriceMode, sortSkonto, zahlungsbedingungSchema, type Zahlungsbedingung } from "@haben/core";
import { and, asc, count, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { UserError } from "../../errors.ts";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { companyDefaults, contactDefaults, type ContactDefaults, type PaymentTerm, paymentTerms } from "../../db/openbuch/zahlungsbedingungen.ts";

/*
 * Zahlungsbedingungen mit Namen. Kontakt und Firmendaten tragen Zahlungsziel und Skonto weiter selbst: Die Bedingung schreibt sie
 * dort hinein, und wer sie direkt ändert, löst die Bedingung (Trigger in editor_0003). So rechnen Rechnung, API und Vorlagen wie bisher.
 */

export class ZahlungsbedingungError extends UserError {}

const werteAus = ({ name, paymentTermDays, skonto, textDe, textEn }: Zahlungsbedingung) => ({
  name,
  paymentTermDays,
  skonto: sortSkonto(skonto),
  textDe,
  textEn,
});

/** Was ein Beleg festhält */
export const belegbedingung = (term: PaymentTerm): Belegbedingung => ({ id: term.id, ...werteAus(term) });

export async function listZahlungsbedingungen({ archiviert = false }: { archiviert?: boolean } = {}, q: Db | Tx = db): Promise<PaymentTerm[]> {
  return q
    .select()
    .from(paymentTerms)
    .where(archiviert ? undefined : isNull(paymentTerms.archivedAt))
    .orderBy(asc(paymentTerms.paymentTermDays), asc(paymentTerms.name));
}

/** Wie viele Kontakte je Bedingung sie gewählt haben, für die Liste */
export async function kontakteJeBedingung(q: Db | Tx = db): Promise<Map<string, number>> {
  const { paymentTermId } = contactDefaults;
  const rows = await q.select({ id: paymentTermId, anzahl: count() }).from(contactDefaults).where(sql`${paymentTermId} is not null`).groupBy(paymentTermId);
  return new Map(rows.map((row) => [row.id!, row.anzahl]));
}

/** Name schon vergeben: vor dem Schreiben geprüft, damit die Meldung sagt, was zu tun ist */
async function nameFrei(tx: Tx, name: string, id: string | null) {
  const [gleich] = await tx
    .select({ id: paymentTerms.id })
    .from(paymentTerms)
    .where(and(isNull(paymentTerms.archivedAt), sql`lower(btrim(${paymentTerms.name})) = lower(${name})`, id ? ne(paymentTerms.id, id) : undefined));
  if (gleich) throw new ZahlungsbedingungError(`„${name}“ gibt es schon. Wähle einen anderen Namen.`);
}

export async function speichereZahlungsbedingung(actor: string, id: string | null, eingabe: Zahlungsbedingung): Promise<PaymentTerm> {
  const werte = werteAus(zahlungsbedingungSchema.parse(eingabe));
  return withActor(actor, async (tx) => {
    await nameFrei(tx, werte.name, id);
    if (id === null) return (await tx.insert(paymentTerms).values(werte).returning())[0]!;
    const [term] = await tx
      .update(paymentTerms)
      .set({ ...werte, updatedAt: new Date() })
      .where(and(eq(paymentTerms.id, id), isNull(paymentTerms.archivedAt)))
      .returning();
    if (!term) throw new ZahlungsbedingungError("Diese Zahlungsbedingung gibt es nicht mehr oder sie ist archiviert.");
    // Kontakte und Firmendaten ziehen mit; Belege und Vorlagen behalten, was sie übernommen haben
    const ziel = { paymentTermDays: term.paymentTermDays, skonto: term.skonto };
    await tx
      .update(schema.contacts)
      .set({ ...ziel, updatedAt: new Date() })
      .where(inArray(schema.contacts.id, tx.select({ id: contactDefaults.id }).from(contactDefaults).where(eq(contactDefaults.paymentTermId, id))));
    if (term.isDefault) await tx.update(schema.company).set(ziel).where(eq(schema.company.id, 1));
    return term;
  });
}

/** Standard für Kunden ohne eigene Angaben: Zahlungsziel und Skonto der Firmendaten; null = keine Bedingung ist Standard */
export async function setzeStandardbedingung(actor: string, id: string | null): Promise<void> {
  await withActor(actor, async (tx) => {
    await tx.update(paymentTerms).set({ isDefault: false, updatedAt: new Date() }).where(eq(paymentTerms.isDefault, true));
    if (id === null) return;
    const [term] = await tx
      .select()
      .from(paymentTerms)
      .where(and(eq(paymentTerms.id, id), isNull(paymentTerms.archivedAt)))
      .for("update");
    if (!term) throw new ZahlungsbedingungError("Diese Zahlungsbedingung gibt es nicht mehr oder sie ist archiviert.");
    await tx.update(schema.company).set({ paymentTermDays: term.paymentTermDays, skonto: term.skonto }).where(eq(schema.company.id, 1));
    await tx.update(paymentTerms).set({ isDefault: true, updatedAt: new Date() }).where(eq(paymentTerms.id, id));
  });
}

/** Archiviert verschwindet sie aus der Auswahl. Kontakte behalten Zahlungsziel und Skonto, nur ohne den Namen und den eigenen Satz. */
export async function archiviereZahlungsbedingung(actor: string, id: string, archiviert: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const [term] = await tx.select().from(paymentTerms).where(eq(paymentTerms.id, id)).for("update");
    if (!term) throw new ZahlungsbedingungError("Zahlungsbedingung nicht gefunden.");
    if (!archiviert) await nameFrei(tx, term.name, id);
    if (archiviert) await tx.update(contactDefaults).set({ paymentTermId: null }).where(eq(contactDefaults.paymentTermId, id));
    await tx
      .update(paymentTerms)
      .set({ archivedAt: archiviert ? new Date() : null, isDefault: false, updatedAt: new Date() })
      .where(eq(paymentTerms.id, id));
  });
}

const VORGABEN_OHNE_KONTAKT: ContactDefaults = { paymentTermId: null, priceMode: null, noGiroCode: false, noPaymentLink: false };

export async function kontaktVorgaben(q: Db | Tx, contactId: string | null): Promise<ContactDefaults> {
  if (!contactId) return VORGABEN_OHNE_KONTAKT;
  const [row] = await q.select().from(contactDefaults).where(eq(contactDefaults.id, contactId));
  if (!row) return VORGABEN_OHNE_KONTAKT;
  const { id: _id, ...vorgaben } = row;
  return vorgaben;
}

/** Vorgaben aller Kontakte für die Auswahl im Editor; nur, wer etwas anderes als die Firma hat */
export async function alleKontaktVorgaben(q: Db | Tx = db): Promise<Map<string, ContactDefaults>> {
  const c = contactDefaults;
  const rows = await q.select().from(c).where(sql`${c.paymentTermId} is not null or ${c.priceMode} is not null or ${c.noGiroCode} or ${c.noPaymentLink}`);
  return new Map(rows.map(({ id, ...vorgaben }) => [id, vorgaben]));
}

export async function setzeKontaktVorgaben(
  tx: Tx,
  contactId: string,
  vorgaben: { [K in keyof ContactDefaults]?: ContactDefaults[K] | undefined },
): Promise<void> {
  const gesetzt = Object.fromEntries(Object.entries(vorgaben).filter(([, wert]) => wert !== undefined));
  if (Object.keys(gesetzt).length > 0) await tx.update(contactDefaults).set(gesetzt).where(eq(contactDefaults.id, contactId));
}

/**
 * Beim Zusammenführen füllt `quelle`, was am bleibenden Kontakt fehlt. Passt ihre Bedingung nicht zu dessen Zahlungsziel und Skonto,
 * lässt die Datenbank sie weg.
 */
export async function vorgabenUebernehmen(tx: Tx, zielId: string, quelleId: string): Promise<void> {
  const [ziel, quelle] = [await kontaktVorgaben(tx, zielId), await kontaktVorgaben(tx, quelleId)];
  await setzeKontaktVorgaben(tx, zielId, {
    paymentTermId: ziel.paymentTermId ?? quelle.paymentTermId,
    priceMode: ziel.priceMode ?? quelle.priceMode,
    noGiroCode: ziel.noGiroCode || quelle.noGiroCode,
    noPaymentLink: ziel.noPaymentLink || quelle.noPaymentLink,
  });
}

export const kontaktVorgabenSchema = z.object({
  paymentTermId: z.uuid().nullable(),
  priceMode: z.enum(PRICE_MODES).nullable(),
  noGiroCode: z.boolean(),
  noPaymentLink: z.boolean(),
});

export async function speichereKontaktVorgaben(actor: string, contactId: string, vorgaben: ContactDefaults): Promise<void> {
  await withActor(actor, (tx) => setzeKontaktVorgaben(tx, contactId, vorgaben));
}

/**
 * Bedingung für einen neuen Beleg: die des Kunden, sonst der Standard, aber nur, wenn der Kunde weder ein eigenes Zahlungsziel noch
 * eigenes Skonto hat
 */
export async function bedingungFuerKunden(q: Db | Tx, contactId: string | null): Promise<Belegbedingung | null> {
  const { paymentTermId } = await kontaktVorgaben(q, contactId);
  const [eigenes] = contactId
    ? await q
        .select({ id: schema.contacts.id })
        .from(schema.contacts)
        .where(and(eq(schema.contacts.id, contactId), sql`(${schema.contacts.paymentTermDays} is not null or ${schema.contacts.skonto} is not null)`))
    : [];
  if (!paymentTermId && eigenes) return null;
  const [term] = await q
    .select()
    .from(paymentTerms)
    .where(paymentTermId ? eq(paymentTerms.id, paymentTermId) : eq(paymentTerms.isDefault, true));
  return term ? belegbedingung(term) : null;
}

/** Netto- oder Bruttopreise für einen neuen Beleg: Vorgabe des Kunden, sonst die der Firma */
export async function preisartFuerKunden(q: Db | Tx, contactId: string | null): Promise<PriceMode> {
  return (await kontaktVorgaben(q, contactId)).priceMode ?? (await firmenPreisart(q));
}

export async function firmenPreisart(q: Db | Tx = db): Promise<PriceMode> {
  const [row] = await q.select({ priceMode: companyDefaults.priceMode }).from(companyDefaults).where(eq(companyDefaults.id, 1));
  return row?.priceMode ?? "netto";
}

export async function setzeFirmenPreisart(actor: string, priceMode: PriceMode): Promise<void> {
  await withActor(actor, (tx) => tx.update(companyDefaults).set({ priceMode }).where(eq(companyDefaults.id, 1)));
}
