import type { Cents } from "@haben/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { ueberweisungen, zahlungErledigt } from "../../db/openbuch/zahlungen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * „Als überwiesen vermerkt“: Was jemand mit dem GiroCode, vom privaten Konto oder gar nicht über die Bank bezahlt hat, etwa
 * weil das Finanzamt es verrechnet, taucht im Bankabgleich nie auf und stünde sonst für immer in der Liste. Gebucht wird
 * nichts. Belege gehen anders: Für sie gibt es „privat bezahlt“ und die Zuordnung im Bankabgleich.
 */

const VERMERKBAR = /^(steuer|lohn|frei):/;

/** `betrag` steht in der Liste; `teil`: nur so viel davon ist bezahlt. Nur beim Lohn, der Rest bleibt dann offen */
export const erledigtSchema = z
  .object({ key: z.string().max(200).regex(VERMERKBAR), betrag: z.int().min(1), teil: z.int().min(1).optional() })
  .refine(({ key, betrag, teil }) => teil === undefined || teil === betrag || (key.startsWith("lohn:") && teil < betrag), {
    message: "Der Betrag ist höher als der offene Lohn.",
    path: ["teil"],
  });

/** Letzter Eintrag je Schlüssel, soweit er noch gilt */
const geltend = sql`${zahlungErledigt.id} in (select distinct on (schluessel) id from openbuch_zahlung_erledigt order by schluessel, created_at desc) and ${zahlungErledigt.erledigt}`;

/** Von diesen Schlüsseln die als überwiesen vermerkten, je mit dem vermerkten Betrag */
export async function erledigteSchluessel(schluessel: readonly string[], q: Db | Tx = db): Promise<Map<string, Cents>> {
  if (schluessel.length === 0) return new Map();
  const e = zahlungErledigt;
  const rows = await q
    .select({ schluessel: e.schluessel, betrag: e.betrag })
    .from(e)
    .where(sql`${inArray(e.schluessel, [...schluessel])} and ${geltend}`);
  return new Map(rows.map((r) => [r.schluessel, r.betrag]));
}

/** Löhne und freie Überweisungen, die zum Lohn gehören, sieht nur, wer das Recht „Lohn“ hat */
const OHNE_LOHN = sql`${zahlungErledigt.schluessel} not like 'lohn:%'
  and not exists (select 1 from openbuch_ueberweisungen w where w.lohn and 'frei:' || w.id = ${zahlungErledigt.schluessel})`;

/** Die zuletzt vermerkten, zum Zurücknehmen; `schluessel`: nur dieser, wie alt er auch ist */
export const erledigteZahlungen = (schluessel?: string) => {
  const e = zahlungErledigt;
  return db
    .select({ schluessel: e.schluessel, titel: e.titel, untertitel: e.untertitel, betrag: e.betrag, createdAt: e.createdAt })
    .from(e)
    .where(and(geltend, sichtDerAnfrage()("lohn") ? undefined : OHNE_LOHN, schluessel === undefined ? undefined : eq(e.schluessel, schluessel)))
    .orderBy(desc(e.createdAt))
    .limit(20);
};

export type ErledigteZahlung = Awaited<ReturnType<typeof erledigteZahlungen>>[number];

/** Freie Überweisungen, die seit diesem Tag als überwiesen vermerkt sind: Dieselbe noch einmal vorbereitet fällt auf (schon-bezahlt.ts) */
export function vermerkteFreie(ibans: readonly string[], seit: string) {
  const e = zahlungErledigt;
  const u = ueberweisungen;
  return db
    .select({
      ueberweisungId: u.id,
      iban: u.iban,
      betrag: e.betrag,
      zweck: sql<string>`case when ${u.zweck} = '' then '' else ${e.untertitel} end`,
      erzeugtAm: e.createdAt,
    })
    .from(e)
    .innerJoin(u, sql`${e.schluessel} = 'frei:' || ${u.id}`)
    .where(
      and(
        geltend,
        inArray(u.iban, [...ibans]),
        sql`(${e.createdAt} at time zone 'Europe/Berlin')::date >= ${seit}`,
        sichtDerAnfrage()("lohn") ? undefined : eq(u.lohn, false),
      ),
    );
}

export async function erledigtSchreiben(
  tx: Tx,
  actor: string,
  eintrag: { schluessel: string; titel: string; untertitel: string; betrag: number },
): Promise<void> {
  await tx.insert(zahlungErledigt).values({ ...eintrag, erledigt: true, createdBy: actor });
}

/** Danach steht die Zahlung wieder in der Liste */
export async function erledigtZuruecknehmen(actor: string, schluessel: string): Promise<void> {
  const [eintrag] = await erledigteZahlungen(schluessel);
  if (!eintrag) throw new ZahlungError("Dazu gibt es keinen Vermerk mehr. Lade die Seite neu.");
  const { createdAt: _, ...werte } = eintrag;
  await withActor(actor, (tx) => tx.insert(zahlungErledigt).values({ ...werte, erledigt: false, createdBy: actor }));
}
