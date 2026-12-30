import { and, desc, inArray, notLike, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { zahlungErledigt } from "../../db/openbuch/zahlungen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * „Als überwiesen vermerkt“: Was jemand mit dem GiroCode, vom privaten Konto oder gar nicht über die Bank bezahlt hat, etwa
 * weil das Finanzamt es verrechnet, taucht im Bankabgleich nie auf und stünde sonst für immer in der Liste. Gebucht wird
 * nichts. Belege gehen anders: Für sie gibt es „privat bezahlt“ und die Zuordnung im Bankabgleich.
 */

const VERMERKBAR = /^(steuer|lohn|frei):/;

export const erledigtSchema = z.object({ key: z.string().max(200).regex(VERMERKBAR), betrag: z.int().min(1) });

/** Letzter Eintrag je Schlüssel, soweit er noch gilt */
const geltend = sql`${zahlungErledigt.id} in (select distinct on (schluessel) id from openbuch_zahlung_erledigt order by schluessel, created_at desc) and ${zahlungErledigt.erledigt}`;

/** Von diesen Schlüsseln die als überwiesen vermerkten */
export async function erledigteSchluessel(schluessel: readonly string[], q: Db | Tx = db): Promise<Set<string>> {
  if (schluessel.length === 0) return new Set();
  const e = zahlungErledigt;
  const rows = await q
    .select({ schluessel: e.schluessel })
    .from(e)
    .where(sql`${inArray(e.schluessel, [...schluessel])} and ${geltend}`);
  return new Set(rows.map((r) => r.schluessel));
}

/** Die zuletzt vermerkten, zum Zurücknehmen */
export const erledigteZahlungen = () => {
  const e = zahlungErledigt;
  return db
    .select({ schluessel: e.schluessel, titel: e.titel, untertitel: e.untertitel, betrag: e.betrag, createdAt: e.createdAt })
    .from(e)
    .where(sichtDerAnfrage()("lohn") ? geltend : and(geltend, notLike(e.schluessel, "lohn:%")))
    .orderBy(desc(e.createdAt))
    .limit(20);
};

export type ErledigteZahlung = Awaited<ReturnType<typeof erledigteZahlungen>>[number];

export async function erledigtSchreiben(
  tx: Tx,
  actor: string,
  eintrag: { schluessel: string; titel: string; untertitel: string; betrag: number },
): Promise<void> {
  await tx.insert(zahlungErledigt).values({ ...eintrag, erledigt: true, createdBy: actor });
}

/** Danach steht die Zahlung wieder in der Liste */
export async function erledigtZuruecknehmen(actor: string, schluessel: string): Promise<void> {
  const eintrag = (await erledigteZahlungen()).find((e) => e.schluessel === schluessel);
  if (!eintrag) throw new ZahlungError("Dazu gibt es keinen Vermerk mehr. Lade die Seite neu.");
  const { createdAt: _, ...werte } = eintrag;
  await withActor(actor, (tx) => tx.insert(zahlungErledigt).values({ ...werte, erledigt: false, createdBy: actor }));
}
