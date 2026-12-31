import { type Cents, compactIban, formatEuro } from "@haben/core";
import { eq, inArray, sql } from "drizzle-orm";
import { ZUORDNUNG_GILT } from "../../db/bank-rueckgabe.ts";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { reisen, reiseUeberweisungen } from "../../db/openbuch/reisen.ts";
import { postenBestaende } from "../posten/index.ts";

/*
 * Vorbereitete Erstattungen von Reisen: Die Reise kann inzwischen auf einem anderen Weg bezahlt sein, bar oder mit einer Abbuchung, die im
 * Bankabgleich ganz oder zum Teil auf ihr steht. Hinaus geht höchstens, was dort noch offen ist.
 */

/** Die Rückgabe der Überweisung `u` nennt ihre Referenz und ist im Bankabgleich einer Reise zugeordnet (posten.ts) */
export const reiseZurueck = sql`(exists (select 1 from openbuch_reise_ueberweisungen r where r.ueberweisung_id = u.ueberweisung_id) and (
  select coalesce(sum(z.amount), 0) from allocations z join bank_transactions x on x.id = z.transaction_id
   where z.kind = 'posten' and z.amount > 0 and ${ZUORDNUNG_GILT} and (x.end_to_end_id = u.end_to_end_id or position(u.end_to_end_id in x.purpose) > 0)
  ) >= u.betrag)`;

export interface Erstattungsstand {
  problem: string | null;
  hinweise: string[];
}

function standVon(nummer: string, betrag: Cents, offen: Cents, andereIban: boolean): Erstattungsstand {
  return {
    problem:
      betrag <= offen ? null : offen > 0 ? `Für die Reise ${nummer} sind nur noch ${formatEuro(offen)} offen` : `Die Reise ${nummer} ist schon ausgezahlt`,
    hinweise: [
      ...(betrag < offen ? [`Für die Reise ${nummer} sind ${formatEuro(offen)} offen, die Überweisung lautet auf weniger`] : []),
      ...(andereIban ? ["In den Angaben zur Person steht eine andere IBAN"] : []),
    ],
  };
}

/** Eine wieder geöffnete Überweisung erstattet dieselbe Reise wie die abgelehnte; sonst böte die Reise eine zweite an */
export async function erstattungUebernehmen(tx: Tx, von: string, nach: string): Promise<void> {
  const r = reiseUeberweisungen;
  const [alt] = await tx.select({ reiseId: r.reiseId }).from(r).where(eq(r.ueberweisungId, von));
  if (alt) await tx.insert(r).values({ ueberweisungId: nach, reiseId: alt.reiseId });
}

/** Stand je Überweisung, die eine Reise erstattet; die übrigen fehlen */
export async function reiseerstattungen(
  ueberweisungen: readonly { id: string; betrag: Cents; iban: string | null }[],
  q: Db | Tx = db,
): Promise<Map<string, Erstattungsstand>> {
  if (ueberweisungen.length === 0) return new Map();
  const e = schema.employees;
  const zeilen = await q
    .select({ id: reiseUeberweisungen.ueberweisungId, nummer: reisen.nummer, postenId: posten.id, iban: e.iban })
    .from(reiseUeberweisungen)
    .innerJoin(reisen, eq(reisen.id, reiseUeberweisungen.reiseId))
    .innerJoin(posten, eq(posten.reiseId, reisen.id))
    .leftJoin(e, eq(e.id, reisen.employeeId))
    .where(
      inArray(
        reiseUeberweisungen.ueberweisungId,
        ueberweisungen.map((u) => u.id),
      ),
    );
  if (zeilen.length === 0) return new Map();
  const bestaende = await postenBestaende(q);
  return new Map(
    zeilen.map((z) => {
      const { betrag, iban } = ueberweisungen.find((u) => u.id === z.id)!;
      return [z.id, standVon(z.nummer!, betrag, bestaende.get(z.postenId)?.bestand ?? 0, compactIban(z.iban ?? "") !== compactIban(iban ?? ""))];
    }),
  );
}
