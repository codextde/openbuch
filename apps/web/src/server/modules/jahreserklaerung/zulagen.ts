import { foerderungKonto, formatEuro, type Kontenrahmen } from "@haben/core";
import { sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";

/** Steuerfreie Zulagen im Wirtschaftsjahr; sie stehen im Jahresüberschuss und gehören nicht zum Einkommen */
export async function steuerfreieZulagen(year: number, kontenrahmen: Kontenrahmen, q: Db | Tx = db): Promise<number> {
  const [zeile] = await q.execute<{ summe: string }>(sql`
    select coalesce(sum(l.credit - l.debit), 0) as summe
    from journal_lines l join journal_entries e on e.id = l.entry_id
    where l.account = ${foerderungKonto(kontenrahmen, "investitionszulage")} and haben_wirtschaftsjahr(e.date) = ${year}`);
  return Number(zeile?.summe ?? 0);
}

/** Sperre der Körperschaft- und Gewerbesteuererklärung: OpenBuch versteuerte die Zulage sonst mit */
export const zulagenFehler = (summe: number): { tone: "fehler"; text: string }[] =>
  summe === 0
    ? []
    : [
        {
          tone: "fehler",
          text: `Im Jahresüberschuss stehen steuerfreie Zulagen über ${formatEuro(summe)}. OpenBuch zieht sie beim Einkommen noch nicht ab; gib die Erklärung über deine Steuerberatung ab.`,
        },
      ];
