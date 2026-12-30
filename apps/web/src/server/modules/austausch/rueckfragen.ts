import { formatEuro } from "@haben/core";
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../lib/format.ts";
import { andereSeite, FRAGE_MAX, type Seite } from "../../../openbuch/austausch/begriffe.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openbuchRueckfragen as fragen, openbuchRueckfrageNachrichten as nachrichten } from "../../db/openbuch/austausch.ts";
import { UserError } from "../../errors.ts";
import { meldeNeues } from "./benachrichtigung.ts";

/*
 * Rückfragen zwischen Firma und Steuerberatung, als Faden an einem Beleg, einem Bankumsatz, einer Rechnung oder ohne Bezug.
 * Offen, bis jemand sie als erledigt vermerkt; wer zuletzt geschrieben hat, wartet auf die andere Seite.
 */

export interface Person {
  id: string;
  name: string;
  seite: Seite;
}

const text = z.string().trim().min(1, "Schreib eine Frage oder Antwort.").max(FRAGE_MAX, `Höchstens ${FRAGE_MAX} Zeichen.`);

export const bezugSchema = z.discriminatedUnion("art", [
  z.object({ art: z.literal("beleg"), id: z.uuid() }),
  z.object({ art: z.literal("umsatz"), id: z.uuid() }),
  z.object({ art: z.literal("rechnung"), id: z.uuid() }),
]);
export type Bezug = z.output<typeof bezugSchema>;

export const frageSchema = z.object({ bezug: bezugSchema.nullable(), text });
export const antwortSchema = z.object({ id: z.uuid(), text });

const SPALTE = { beleg: fragen.documentId, umsatz: fragen.transactionId, rechnung: fragen.invoiceId } as const;

/** Wie die Frage ihren Bezug nennt, auch wenn die andere Seite ihn nicht öffnen kann */
async function bezugText(tx: Tx, { art, id }: Bezug): Promise<string> {
  if (art === "beleg") {
    const { documents: d } = schema;
    const [beleg] = await tx.select({ name: d.supplierName, datei: d.filename, nummer: d.invoiceNumber }).from(d).where(eq(d.id, id));
    if (beleg) return [beleg.name || beleg.datei, beleg.nummer].filter(Boolean).join(" · ").slice(0, 300);
  } else if (art === "umsatz") {
    const { bankTransactions: t } = schema;
    const [umsatz] = await tx.select({ am: t.bookingDate, wer: t.counterpartyName, zweck: t.purpose, betrag: t.amount }).from(t).where(eq(t.id, id));
    if (umsatz) return [formatDate(umsatz.am), umsatz.wer || umsatz.zweck, formatEuro(umsatz.betrag)].filter(Boolean).join(" · ").slice(0, 300);
  } else {
    const { invoices: i, contacts: c } = schema;
    // Entwürfe sieht die Steuerberatung nicht; eine Frage dazu verriete sie
    const [rechnung] = await tx
      .select({ nummer: i.number, kunde: c.name })
      .from(i)
      .leftJoin(c, eq(c.id, i.contactId))
      .where(and(eq(i.id, id), isNotNull(i.number)));
    if (rechnung) return [`Rechnung ${rechnung.nummer}`, rechnung.kunde].filter(Boolean).join(" · ").slice(0, 300);
  }
  throw new UserError("Diesen Vorgang gibt es nicht mehr.");
}

export async function stelleRueckfrage(person: Person, eingabe: z.output<typeof frageSchema>): Promise<string> {
  const id = await withActor(person.id, async (tx) => {
    const { bezug } = eingabe;
    const [frage] = await tx
      .insert(fragen)
      .values({
        seite: person.seite,
        erstelltVon: person.id,
        bezug: bezug ? await bezugText(tx, bezug) : "",
        documentId: bezug?.art === "beleg" ? bezug.id : null,
        transactionId: bezug?.art === "umsatz" ? bezug.id : null,
        invoiceId: bezug?.art === "rechnung" ? bezug.id : null,
      })
      .returning({ id: fragen.id });
    await schreibe(tx, person, frage!.id, eingabe.text);
    return frage!.id;
  });
  meldeNeues(andereSeite(person.seite));
  return id;
}

const schreibe = (tx: Tx, person: Person, rueckfrageId: string, inhalt: string) =>
  tx.insert(nachrichten).values({ rueckfrageId, seite: person.seite, von: person.id, name: person.name, text: inhalt });

/** Antwort oder Nachtrag. Zu einer erledigten Frage öffnet eine neue Nachricht sie wieder */
export async function antworte(person: Person, { id, text: inhalt }: z.output<typeof antwortSchema>): Promise<void> {
  await withActor(person.id, async (tx) => {
    const [frage] = await tx.select({ erledigtAt: fragen.erledigtAt }).from(fragen).where(eq(fragen.id, id)).for("update");
    if (!frage) throw new UserError("Diese Frage gibt es nicht mehr.");
    if (frage.erledigtAt) await tx.update(fragen).set({ erledigtAt: null }).where(eq(fragen.id, id));
    await schreibe(tx, person, id, inhalt);
  });
  meldeNeues(andereSeite(person.seite));
}

/** Vermerkt eine Frage als erledigt oder öffnet sie wieder; zweimal dasselbe ändert nichts */
export async function setzeErledigt(person: Pick<Person, "id">, id: string, erledigt: boolean): Promise<void> {
  await withActor(person.id, (tx) =>
    tx
      .update(fragen)
      .set({ erledigtAt: erledigt ? sql`now()` : null })
      .where(and(eq(fragen.id, id), erledigt ? isNull(fragen.erledigtAt) : isNotNull(fragen.erledigtAt))),
  );
}

export interface Rueckfrage {
  id: string;
  seite: Seite;
  bezug: { art: Bezug["art"]; id: string } | null;
  bezugText: string;
  erstelltAt: Date;
  erledigtAt: Date | null;
  /** Wer als Nächstes dran ist; null, wenn erledigt */
  wartetAuf: Seite | null;
  nachrichten: { id: string; seite: Seite; name: string; text: string; erstelltAt: Date }[];
}

/** Bis so viele erledigte Fragen zeigt die Seite; offene stehen immer alle da */
const ERLEDIGTE_MAX = 50;

async function lade(wo: SQL | undefined, erledigteMax = ERLEDIGTE_MAX): Promise<Rueckfrage[]> {
  const offene = await db
    .select()
    .from(fragen)
    .where(and(isNull(fragen.erledigtAt), wo))
    .orderBy(asc(fragen.erstelltAt));
  const erledigte = await db
    .select()
    .from(fragen)
    .where(and(isNotNull(fragen.erledigtAt), wo))
    .orderBy(desc(fragen.erledigtAt))
    .limit(erledigteMax);
  const alle = [...offene, ...erledigte];
  if (alle.length === 0) return [];
  const texte = await db
    .select({
      id: nachrichten.id,
      rueckfrageId: nachrichten.rueckfrageId,
      seite: nachrichten.seite,
      name: nachrichten.name,
      text: nachrichten.text,
      erstelltAt: nachrichten.erstelltAt,
    })
    .from(nachrichten)
    .where(
      inArray(
        nachrichten.rueckfrageId,
        alle.map(({ id }) => id),
      ),
    )
    .orderBy(asc(nachrichten.erstelltAt));
  return alle.map(({ id, seite, documentId, transactionId, invoiceId, bezug, erstelltAt, erledigtAt }) => {
    const faden = texte.filter((t) => t.rueckfrageId === id).map(({ rueckfrageId: _, ...rest }) => rest);
    return {
      id,
      seite,
      bezug: documentId
        ? { art: "beleg", id: documentId }
        : transactionId
          ? { art: "umsatz", id: transactionId }
          : invoiceId
            ? { art: "rechnung", id: invoiceId }
            : null,
      bezugText: bezug,
      erstelltAt,
      erledigtAt,
      wartetAuf: erledigtAt ? null : andereSeite(faden.at(-1)?.seite ?? seite),
      nachrichten: faden,
    };
  });
}

/** Alle offenen und die letzten erledigten Fragen */
export const ladeRueckfragen = () => lade(undefined);

export const rueckfragenZu = ({ art, id }: Bezug) => lade(eq(SPALTE[art], id));

/** Für die Startseiten: offene Fragen, bei denen die Seite dran ist, und alle offenen */
export async function rueckfragenStand(seite: Seite): Promise<{ fuerMich: number; offen: number }> {
  const zuletzt = sql<Seite>`(select ${nachrichten.seite} from ${nachrichten} where ${nachrichten.rueckfrageId} = ${fragen.id} order by ${nachrichten.erstelltAt} desc limit 1)`;
  const [stand] = await db
    .select({ offen: count(), fuerMich: sql<number>`count(*) filter (where ${zuletzt} <> ${seite})`.mapWith(Number) })
    .from(fragen)
    .where(isNull(fragen.erledigtAt));
  return stand ?? { fuerMich: 0, offen: 0 };
}
