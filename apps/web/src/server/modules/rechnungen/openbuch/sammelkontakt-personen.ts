import type { Buyer } from "@haben/dokumente";
import { inArray, sql } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../../db/index.ts";
import type { heutigerKontaktVon } from "../../stammdaten/index.ts";
import { buyerFrom } from "../invoice-document.ts";
import { briefempfaenger } from "../mahnanschrift.ts";

/*
 * Wer hinter den Rechnungen eines Sammelkontakts steht: Ein Brief über mehrere Rechnungen darf nur die derselben Person nennen
 * (#4485). Dieselbe Person ist, wer gleich heißt und gleich wohnt.
 */

type Kontakt = NonNullable<Awaited<ReturnType<typeof heutigerKontaktVon>>>;

const AM_KONTAKT = "kontakt";

export interface Person {
  schluessel: string;
  /** null, wenn die Rechnung niemanden nennt */
  name: string | null;
  /** Für den Brief; null, wenn die Anschrift nicht reicht, dann nennt `problem` den Grund */
  buyer: Buyer | null;
  problem: string | null;
}

/** Die letzte Ersatzrechnung je Rechnung, sonst sie selbst: Was offen ist, gehört zu ihr */
async function geltende(ids: string[], q: Db | Tx): Promise<Map<string, string>> {
  const rows = await q.execute<{ erste: string; id: string }>(sql`with recursive kette as (
      select id, id as erste, 0 as tiefe from invoices where id = any(${sql.param(ids)}::uuid[])
      union all select i.id, k.erste, k.tiefe + 1 from invoices i join kette k on i.replaces_invoice_id = k.id where i.status = 'final'
    ) select distinct on (erste) erste, id from kette order by erste, tiefe desc`);
  return new Map([...rows].map(({ erste, id }) => [erste, id]));
}

const gleich = (texte: (string | undefined)[]) => JSON.stringify(texte.map((text = "") => text.trim().replace(/\s+/g, " ").toLowerCase()));

async function personen(ids: string[], kontakt: Kontakt, q: Db | Tx): Promise<Map<string, Person>> {
  const { id, buyer, externalSource, lexofficeVoucherId, correctsId, replacesInvoiceId, xml } = schema.invoices;
  const rows = await q
    .select({
      ...{ id, buyer, externalSource, lexofficeVoucherId, correctsId, replacesInvoiceId },
      xml: sql<
        string | null
      >`case when ${buyer} -> 'empfaenger' is null and (${externalSource} is not null or ${lexofficeVoucherId} is not null) then ${xml} end`,
    })
    .from(schema.invoices)
    .where(inArray(id, ids));
  const gefunden = rows.map((r) => ({ id: r.id, davor: r.correctsId ?? r.replacesInvoiceId, ziel: briefempfaenger(r, kontakt) }));
  // Eine ältere Korrektur nennt den Empfänger nicht selbst, ihre Rechnung schon
  const davor = gefunden.flatMap((r) => (r.ziel && !r.ziel.empfaenger && r.davor ? [r.davor] : []));
  const frueher = davor.length > 0 ? await personen(davor, kontakt, q) : new Map<string, Person>();
  return new Map(
    gefunden.map(({ id: rechnung, davor: vorige, ziel }): [string, Person] => {
      if (!ziel) return [rechnung, { schluessel: AM_KONTAKT, name: kontakt.name, buyer: buyerFrom(kontakt), problem: null }];
      const { empfaenger, ...brief } = ziel;
      if (!empfaenger) return [rechnung, (vorige && frueher.get(vorige)) || { schluessel: "ohne", name: null, ...brief }];
      const { name, strasse, plz, ort } = empfaenger;
      return [rechnung, { schluessel: gleich([name, strasse, plz, ort]), name, ...brief }];
    }),
  );
}

/** Empfänger je Rechnung, wenn dahinter mehrere Personen stehen können; null, wenn alle dem Kontakt selbst gehören */
export async function personenDerRechnungen(ids: string[], kontakt: Kontakt, q: Db | Tx): Promise<Map<string, Person> | null> {
  const jetzt = await geltende(ids, q);
  const je = await personen([...jetzt.values()], kontakt, q);
  if (!kontakt.isSammelkontakt && [...je.values()].every((p) => p.schluessel === AM_KONTAKT)) return null;
  return new Map([...jetzt].map(([erste, id]) => [erste, je.get(id)!]));
}
