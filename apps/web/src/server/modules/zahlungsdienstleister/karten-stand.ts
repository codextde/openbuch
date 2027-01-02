import type { KartenBuchung, KartenWissen, Entscheidung } from "@haben/import";
import { and, eq, inArray, min, sql } from "drizzle-orm";
import { inBloecken, ZEILEN_JE_BLOCK } from "../../db/in-bloecken.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { geltenderUmsatzSql, kartenBuchungen, kartenKonten } from "../../db/openbuch/karten.ts";

/*
 * Was OpenBuch sich je Konto bei einem Kartenanbieter merkt: die Antworten zur Richtung, das zuletzt genannte Guthaben, bis wann Belege
 * geholt sind (openbuch_karten_konten) und zu jeder Buchung den Beleg ihrer Richtung oder was ihr fehlt (openbuch_karten_buchungen).
 */

export type KartenKonto = typeof kartenKonten.$inferSelect;
export type KartenZeileDb = typeof kartenBuchungen.$inferSelect;
/** Anbieter und Kennung des Kontos dort, wie psp_connections.provider und account_id */
export interface Quelle {
  anbieter: string;
  konto: string;
}

export const dasKonto = ({ anbieter, konto }: Quelle) => and(eq(kartenKonten.anbieter, anbieter), eq(kartenKonten.konto, konto));
export const dieBuchungen = ({ anbieter, konto }: Quelle) => and(eq(kartenBuchungen.anbieter, anbieter), eq(kartenBuchungen.konto, konto));

export async function kartenStand(quelle: Quelle): Promise<KartenKonto | null> {
  const [stand] = await db.select().from(kartenKonten).where(dasKonto(quelle));
  return stand ?? null;
}

/** Der in der Verbindung gewählte erste Tag; null ohne Verbindung */
export async function ersterTag({ anbieter, konto }: Quelle): Promise<string | null> {
  const c = schema.pspConnections;
  const [row] = await db
    .select({ ab: c.abrufStart })
    .from(c)
    .where(and(eq(c.provider, anbieter), eq(c.accountId, konto)));
  return row?.ab ?? null;
}

/** Ab diesem Tag wartet noch eine Buchung: Bis sie entschieden ist, liest jeder Abruf so weit zurück */
export async function wartetAb(quelle: Quelle): Promise<string | null> {
  const [row] = await db
    .select({ tag: min(kartenBuchungen.tag) })
    .from(kartenBuchungen)
    .where(and(dieBuchungen(quelle), eq(kartenBuchungen.stand, "wartet")));
  return row?.tag ?? null;
}

/** Was OpenBuch zu diesen Buchungen schon weiß */
export async function kartenWissen(quelle: Quelle, stand: KartenKonto | null, ids: readonly string[]) {
  const [m, s, t] = [schema.importMovements, schema.importSources, schema.bankTransactions];
  const zeilen = new Map(
    (
      await inBloecken(ids, (block) =>
        db
          .select()
          .from(kartenBuchungen)
          .where(and(dieBuchungen(quelle), inArray(kartenBuchungen.buchungId, block))),
      )
    ).map((z) => [z.buchungId, z]),
  );
  const imKonto = await inBloecken(ids, (block) =>
    db
      .select({ id: m.sourceEventId, betrag: t.amount })
      .from(m)
      .innerJoin(s, eq(s.id, m.sourceId))
      .innerJoin(t, sql`${t.id} = ${geltenderUmsatzSql}`)
      .where(and(eq(s.provider, quelle.anbieter), eq(s.externalAccountId, quelle.konto), eq(m.component, "main"), inArray(m.sourceEventId, block))),
  );
  const einzeln = [...zeilen.values()].flatMap((z) =>
    z.antwort === null ? [] : [[z.buchungId, { richtung: z.antwort, unterschied: z.unterschied }] as const],
  );
  const wissen: KartenWissen = { antworten: stand?.antworten ?? {}, einzeln: new Map(einzeln), uebernommen: new Map(imKonto.map((u) => [u.id, u.betrag])) };
  return { zeilen, wissen };
}

type Spalten = Pick<KartenZeileDb, "stand" | "beleg" | "braucht" | "grund">;
const spalten = (e: Entscheidung): Spalten =>
  e.ergebnis === "gebucht"
    ? { stand: "gebucht", beleg: e.beleg, braucht: null, grund: "" }
    : { stand: e.ergebnis, beleg: null, braucht: e.ergebnis === "wartet" ? e.braucht : null, grund: e.grund };

/** Hält zu jeder Buchung fest, was entschieden ist. Eine gebuchte behält ihren Beleg, eine Antwort bleibt stehen */
export async function merkeBuchungen(
  tx: Tx,
  { anbieter, konto }: Quelle,
  buchungen: readonly (KartenBuchung & { unterschied?: number | null })[],
  entscheidungen: ReadonlyMap<string, Entscheidung>,
  gesehenAm: Date,
): Promise<void> {
  const k = kartenBuchungen;
  const werte = buchungen.map((b) => ({
    ...{ anbieter, konto, buchungId: b.id, tag: b.tag, name: b.name, art: b.art, genannt: b.genannt, unterschied: b.unterschied ?? null, gesehenAm },
    ...{ raus: b.als(-1), rein: b.als(1), ...spalten(entscheidungen.get(b.id)!) },
  }));
  const neu = (spalte: string) => sql.raw(`excluded.${spalte}`);
  await inBloecken(
    werte,
    async (block) => {
      await tx
        .insert(k)
        .values(block)
        .onConflictDoUpdate({
          target: [k.anbieter, k.konto, k.buchungId],
          set: {
            ...{ stand: neu("stand"), beleg: neu("beleg"), braucht: neu("braucht"), grund: neu("grund"), tag: neu("tag"), name: neu("name") },
            ...{ art: neu("art"), genannt: neu("genannt"), unterschied: neu("unterschied"), raus: neu("raus"), rein: neu("rein") },
            // Die Antwort galt dem, was das Guthaben damals zeigte; eine, der es widerspricht, gilt nicht
            antwort: sql`case when ${k.antwort} <> 0 and (${k.unterschied} is distinct from excluded.unterschied or excluded.braucht = 'einzeln') then null else ${k.antwort} end`,
          },
          setWhere: sql`${k.stand} <> 'gebucht' and (${k.stand}, ${k.beleg}, ${k.braucht}, ${k.grund}, ${k.tag}, ${k.genannt}, ${k.unterschied}, ${k.raus}, ${k.rein})
            is distinct from (excluded.stand, excluded.beleg, excluded.braucht, excluded.grund, excluded.tag, excluded.genannt, excluded.unterschied, excluded.raus, excluded.rein)`,
        });
      return [];
    },
    ZEILEN_JE_BLOCK,
  );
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

/** Hat jemand geantwortet, seit `stand` gelesen wurde? Dann gilt, was danach gerechnet wurde, nicht mehr */
export async function seitdemBeantwortet(tx: Tx, quelle: Quelle, stand: KartenKonto | null): Promise<boolean> {
  const [jetzt] = await tx.select({ am: kartenKonten.bestaetigtAm }).from(kartenKonten).where(dasKonto(quelle)).for("update");
  return (jetzt?.am?.getTime() ?? null) !== (stand?.bestaetigtAm?.getTime() ?? null);
}
