import type { Cents } from "@haben/core";
import type { KartenBuchung, Nennung } from "@haben/import";
import { and, eq, gt, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../db/in-bloecken.ts";
import { db, type Tx } from "../../db/index.ts";
import { kartenBuchungen, kartenKonten } from "../../db/openbuch/karten.ts";

/*
 * Was OpenBuch sich je Konto bei einem Kartenanbieter merkt: das erste und das letzte Guthaben (openbuch_karten_konten) und jede gelesene
 * Buchung mit dem, was daraus wurde (openbuch_karten_buchungen). Alles Übrige folgt daraus bei jedem Abruf neu.
 */

export type KartenKonto = typeof kartenKonten.$inferSelect;
export type KartenZeile = typeof kartenBuchungen.$inferSelect;
type NeueZeile = typeof kartenBuchungen.$inferInsert;
/** Anbieter und Kennung des Kontos dort, wie psp_connections.provider und account_id */
export interface Quelle {
  anbieter: string;
  konto: string;
}

const k = kartenBuchungen;
export const dasKonto = ({ anbieter, konto }: Quelle) => and(eq(kartenKonten.anbieter, anbieter), eq(kartenKonten.konto, konto));
export const dieBuchungen = ({ anbieter, konto }: Quelle) => and(eq(k.anbieter, anbieter), eq(k.konto, konto));
export const alsImportquelle = ({ anbieter, konto }: Quelle) => ({ provider: anbieter, externalAccountId: konto });

/** Umsätze, die ein Mensch für einen fehlenden Betrag eingetragen hat, stehen mit eigener Kennung zwischen den Buchungen */
const VON_HAND = "hand-";
export const vonHandId = (id: string) => `${VON_HAND}${id}`;
export const istVonHand = (buchungId: string) => buchungId.startsWith(VON_HAND);

/** Die Entscheidung eines Menschen steht noch nicht so im Konto */
export const andersEntschieden = and(ne(k.stand, "wartet"), ne(k.stand, "davor"), sql`coalesce(${k.antwort}, ${k.betrag}, 0) <> coalesce(${k.betrag}, 0)`);

export async function kartenStand(quelle: Quelle): Promise<KartenKonto | null> {
  const [stand] = await db.select().from(kartenKonten).where(dasKonto(quelle));
  return stand ?? null;
}

/** Zeilen zu diesen Buchungen und alle, bei denen etwas zu tun ist: wartend, anders entschieden oder nur vorläufig */
export async function kartenZeilen(quelle: Quelle, ids: readonly string[]): Promise<Map<string, KartenZeile>> {
  const zuTun = await db
    .select()
    .from(k)
    .where(and(dieBuchungen(quelle), or(eq(k.stand, "wartet"), andersEntschieden, k.vorlaeufig)));
  const gelesene = await inBloecken(ids, (block) =>
    db
      .select()
      .from(k)
      .where(and(dieBuchungen(quelle), inArray(k.buchungId, block))),
  );
  return new Map([...zuTun, ...gelesene].map((z) => [z.buchungId, z]));
}

/** Ab diesem Tag ist noch etwas zu tun: So weit liest jeder Abruf zurück */
export async function offenAb(quelle: Quelle): Promise<string | null> {
  const [row] = await db
    .select({ tag: sql<string | null>`min(${k.tag})::text` })
    .from(k)
    .where(and(dieBuchungen(quelle), or(eq(k.stand, "wartet"), andersEntschieden)));
  return row?.tag ?? null;
}

/** Was am letzten Guthaben seit dem ersten keine Buchung erklärt, und ob je ein Betrag mit Minus kam */
export async function unerklaert(stand: KartenKonto | null): Promise<{ offen: Cents; vorzeichen: boolean }> {
  if (!stand) return { offen: 0, vorzeichen: false };
  const { saldo, erstesGuthaben, erstesAm } = stand;
  const [row] = await db
    .select({
      summe: sql<string>`coalesce(sum(coalesce(${k.bewegt}, ${k.betrag}, 0)) filter (where ${erstesAm ? gt(k.gesehenAm, erstesAm) : sql`false`}), 0)`,
      vorzeichen: sql<boolean>`coalesce(bool_or(${k.genannt} < 0 and not starts_with(${k.buchungId}, ${VON_HAND})), false)`,
    })
    .from(k)
    .where(dieBuchungen(stand));
  return { offen: saldo === null || erstesGuthaben === null ? 0 : saldo - erstesGuthaben - Number(row!.summe), vorzeichen: row!.vorzeichen };
}

export const alsNennung = (z: KartenZeile): Nennung => ({ id: z.buchungId, genannt: z.genannt, richtung: z.richtung, umkehrbar: z.umkehrbar });

/** Eine Buchung mit dem, was aus ihr wurde, als Zeile */
export const alsZeile = (
  { anbieter, konto }: Quelle,
  b: KartenBuchung,
  teile: Pick<NeueZeile, "stand" | "gesehenAm"> & Partial<Pick<NeueZeile, "grund" | "betrag" | "antwort" | "vorlaeufig" | "lesung">>,
): NeueZeile => ({
  ...{ anbieter, konto, buchungId: b.id, tag: b.tag, name: b.name, genannt: b.genannt, richtung: b.richtung, umkehrbar: b.umkehrbar },
  ...{ bewegt: b.bewegt, raus: b.als(-1), rein: b.als(1), ...teile },
});

/** Schreibt Zeilen neu. Solange eine Buchung wartet, bleibt die Antwort eines Menschen stehen, und wann sie zuerst gelesen wurde, immer */
export async function merkeZeilen(tx: Tx, zeilen: readonly NeueZeile[]): Promise<void> {
  const neu = (spalte: string) => sql.raw(`excluded.${spalte}`);
  const spalten = {
    ...{ stand: neu("stand"), grund: neu("grund"), tag: neu("tag"), name: neu("name"), genannt: neu("genannt"), richtung: neu("richtung") },
    ...{ umkehrbar: neu("umkehrbar"), bewegt: neu("bewegt"), betrag: neu("betrag"), vorlaeufig: neu("vorlaeufig"), lesung: neu("lesung") },
    ...{ raus: neu("raus"), rein: neu("rein") },
    antwort: sql`case when excluded.stand = 'wartet' then coalesce(excluded.antwort, ${k.antwort}) else excluded.antwort end`,
  };
  const vorher = Object.keys(spalten).map((name) => k[name as keyof typeof spalten]);
  await inBloecken(
    [...zeilen],
    async (block) => {
      await tx
        .insert(k)
        .values(block)
        .onConflictDoUpdate({
          target: [k.anbieter, k.konto, k.buchungId],
          set: spalten,
          // Ohne Änderung kein Eintrag im Protokoll
          setWhere: sql`(${sql.join(vorher, sql`, `)}) is distinct from (${sql.join(Object.values(spalten), sql`, `)})`,
        });
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
}

/** Diese Antworten bestätigt das Guthaben inzwischen: Sie lassen sich nicht mehr ändern */
export async function bestaetige(tx: Tx, quelle: Quelle, ids: readonly string[]): Promise<void> {
  await inBloecken(ids, async (block) => {
    await tx
      .update(k)
      .set({ antwort: null, vorlaeufig: false })
      .where(and(dieBuchungen(quelle), inArray(k.buchungId, block)));
    return [];
  });
}

/** Was nur eine Lesart ins Konto brachte, die das Guthaben inzwischen widerlegt, gilt als vorläufig: Der nächste Abruf liest es neu */
export async function zweifleAn(tx: Tx, quelle: Quelle): Promise<void> {
  await tx
    .update(k)
    .set({ vorlaeufig: true })
    .where(and(dieBuchungen(quelle), eq(k.stand, "gebucht"), isNull(k.antwort), isNull(k.bewegt)));
}

/** Vergisst wartende Buchungen ab diesem Tag, die der Anbieter nicht mehr nennt */
export async function vergissVerschwundene(tx: Tx, quelle: Quelle, ab: string, genannte: ReadonlySet<string>): Promise<void> {
  const wartende = await tx
    .select({ id: k.buchungId })
    .from(k)
    .where(and(dieBuchungen(quelle), eq(k.stand, "wartet"), gte(k.tag, ab)));
  const weg = wartende.flatMap(({ id }) => (genannte.has(id) || istVonHand(id) ? [] : id));
  await inBloecken(weg, async (block) => {
    await tx.delete(k).where(and(dieBuchungen(quelle), inArray(k.buchungId, block)));
    return [];
  });
}

export async function merkeKonto(
  tx: Tx,
  { anbieter, konto }: Quelle,
  werte: Partial<Omit<typeof kartenKonten.$inferInsert, "anbieter" | "konto" | "createdAt">>,
) {
  await tx
    .insert(kartenKonten)
    .values({ anbieter, konto, ...werte })
    .onConflictDoUpdate({ target: [kartenKonten.anbieter, kartenKonten.konto], set: werte });
}
