import { and, desc, eq, sql } from "drizzle-orm";
import { inRuhezeit, wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { berlinDateHour } from "@haben/core";
import { db } from "../../db/index.ts";
import { benachrichtigungen as b } from "../../db/openbuch/benachrichtigung.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";
import { nurSichtbare } from "./sicht.ts";
import { ladeWahl } from "./wahl.ts";

/*
 * Mitteilungen für die OpenBuch-App, die sie selbst abholt. Dieselben Zeilen wie für die Glocke und für Mitteilungen im Browser; es
 * zählt, was die Person für „Gerät“ gewählt hat.
 */

const HOECHSTENS = 50;
/** Eine Zeile trägt die Zeit, zu der ihre Transaktion begann. Jüngere warten, sonst überspränge die Marke eine, die noch nicht fertig war */
const REIFE = sql`interval '10 seconds'`;

const mikro = sql<string>`(extract(epoch from ${b.erstelltAt}) * 1000000)::bigint`;
const MARKE = /^(\d{1,18})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
export const istMarke = (wert: string): boolean => MARKE.test(wert);

export interface AppMitteilung {
  id: string;
  titel: string;
  text: string;
  pfad: string;
  zeit: string;
  gelesen: boolean;
}

/**
 * Die neuesten 50, neueste zuerst; mit `nach` nur, was seit dieser Marke dazukam. In der Ruhezeit kommt mit `nach` nichts, und die
 * Marke bleibt stehen: Danach holt die App es nach.
 */
export async function mitteilungenFuerApp(wer: Betrachter, nach: string | null, jetzt = new Date()): Promise<{ data: AppMitteilung[]; cursor: string | null }> {
  const { wege, ruheVon, ruheBis } = await ladeWahl(wer.id);
  if (nach !== null && inRuhezeit(berlinDateHour(jetzt).hour, ruheVon, ruheBis)) return { data: [], cursor: nach };
  const teile = nach === null ? null : MARKE.exec(nach);
  const neuer = teile ? sql`(${mikro}, ${b.id}) > (${teile[1]}::bigint, ${teile[2]}::uuid)` : undefined;
  const zeilen = await db
    .select({
      id: b.id,
      art: b.art,
      titel: b.titel,
      text: b.text,
      pfad: b.pfad,
      erstelltAt: b.erstelltAt,
      gelesenAt: b.gelesenAt,
      marke: sql<string>`${mikro}::text`,
    })
    .from(b)
    .where(and(eq(b.userId, wer.id), sql`${b.erstelltAt} <= now() - ${REIFE}`, neuer))
    .orderBy(desc(b.erstelltAt), desc(b.id))
    .limit(HOECHSTENS);
  const gewaehlt = zeilen.filter(({ art }) => wegeVon(wege, art).push);
  const data = (await nurSichtbare(wer, gewaehlt)).map(({ id, titel, text, pfad, erstelltAt, gelesenAt }) => ({
    id,
    titel,
    text,
    pfad,
    zeit: erstelltAt.toISOString(),
    gelesen: gelesenAt !== null,
  }));
  return { data, cursor: zeilen[0] ? `${zeilen[0].marke}.${zeilen[0].id}` : nach };
}
