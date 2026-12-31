import { inArray, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db } from "../../../db/index.ts";
import { umsatzBeleg } from "../../../db/openbuch/bankabgleich.ts";
import { periodReported } from "../../buchhaltung/index.ts";
import { type AutoLauf, type Meldung, zeitraumGemeldet } from "../auto-meldungen.ts";
import { AUTO_ZUORDNUNG_ACTOR } from "../auto-zuordnung-kennzeichen.ts";
import { externeHerkunft } from "../externe-herkunft.ts";
import { type AbbuchungZumBeleg, abbuchungenZuBelegen } from "./zahlung-zum-beleg.ts";
import { ordneBelegenZuIn } from "./zahlung-umhaengen.ts";

/*
 * Ein Beleg, der vor dem Buchen bezahlt wurde: Mit dem Buchen bekommt er seine Abbuchung ohne Klick, auf jedem eigenen Konto. Die
 * Zahlung gab jemand für genau diesen Beleg frei, sie nennt seine Nummer, oder jemand hat gesagt, dass sie dazugehört.
 */

/** Gebuchte Belege ohne Zahlung, die vor dem Buchen überwiesen wurden oder deren Abbuchung jemand für sie festgehalten hat */
async function bezahltVorDemBuchen(): Promise<string[]> {
  const rows = await db.execute<{ id: string }>(sql`
    select d.id from documents d
     where d.status = 'gebucht' and not exists (select 1 from allocations z where z.document_id = d.id)
       and (exists (select 1 from openbuch_umsatz_beleg o where o.document_id = d.id and o.gehoert)
         or exists (select 1 from openbuch_ueberweisungen u where u.document_id = d.id and u.art = 'beleg' and u.status = 'erzeugt' and d.locked_at > u.created_at))`);
  return rows.map((r) => r.id);
}

/** Offen, eindeutig und nicht von Hand oder von einem Dienst über die REST-API gelenkt; ein „Ja“ geht jedem davon vor */
async function zuzuordnen(abbuchungen: readonly AbbuchungZumBeleg[]): Promise<AbbuchungZumBeleg[]> {
  const offene = [...new Map(abbuchungen.filter((a) => a.art === "sicher" && a.gebuchtAls === null).map((a) => [a.transactionId, a])).values()];
  if (offene.length === 0) return [];
  const ids = offene.map((a) => a.transactionId);
  const beruehrt = await db.execute<{ id: string }>(sql`select distinct transaction_id as id from allocations where transaction_id in ${ids}`);
  const extern = await externeHerkunft(ids);
  const o = umsatzBeleg;
  const bejaht = await db
    .select({ id: o.transactionId })
    .from(o)
    .where(sql`${inArray(o.transactionId, ids)} and ${o.gehoert}`);
  return offene.filter(({ transactionId: id }) => bejaht.some((b) => b.id === id) || (!beruehrt.some((b) => b.id === id) && !extern.has(id)));
}

/** Ohne `documentId` alle, deren Zahlung noch nicht zugeordnet ist */
export async function vorabZahlungenZuordnen(documentId?: string): Promise<AutoLauf> {
  const abbuchungen = await abbuchungenZuBelegen(documentId ? [documentId] : await bezahltVorDemBuchen());
  const meldungen: Meldung[] = [];
  // let: Jede Abbuchung bucht in ihrer eigenen Transaktion, gezählt werden die gelungenen
  let gebucht = 0;
  for (const a of await zuzuordnen([...abbuchungen.values()].flat())) {
    if (await periodReported(db, a.tag)) {
      meldungen.push(zeitraumGemeldet({ id: a.transactionId, bookingDate: a.tag, counterpartyName: a.name }));
      continue;
    }
    const belege = a.belege.filter((b) => b.gebucht).map((b) => b.documentId);
    try {
      if (await withActor(AUTO_ZUORDNUNG_ACTOR, (tx) => ordneBelegenZuIn(tx, a.transactionId, a.zusammen ? belege : belege.slice(0, 1)))) gebucht += 1;
    } catch (error) {
      meldungen.push({
        umsatzId: a.transactionId,
        text: `Automatische Zuordnung der Zahlung: ${error instanceof Error ? error.message : "Unbekannter Fehler"}`,
      });
    }
  }
  return { gebucht, meldungen };
}

/** Gleich nach dem Buchen; der Beleg ist dann schon gebucht, ein Fehler hier ändert daran nichts und der stündliche Lauf versucht es erneut */
export async function vorabZahlungZuordnen(documentId: string): Promise<void> {
  await vorabZahlungenZuordnen(documentId).catch((error) => console.error("Zahlung vor dem Buchen zuordnen", error));
}
