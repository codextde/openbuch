import { inArray, or, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import { ueberweisungPosten as postenTabelle, zahlungVerschieden } from "../../db/openbuch/zahlungen.ts";
import { nichtAus, ohneZahlung, ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";

/*
 * Zwei Zahlungen sehen gleich aus. „Trotzdem weiter“ bei einer heißt nur, dass diese hinausgehen soll: Die andere behält ihre Frage
 * und zeigt, dass die erste bezahlt ist. Als verschieden gelten sie erst, wenn beide im selben Klick hinausgehen oder jemand sagt,
 * dass es zwei Rechnungen sind, und nur solange keine davon verworfen wird oder bei der Bank scheitert. Gemerkt wird das Paar und
 * nicht der Hinweis, denn dessen Wortlaut ändert sich, sobald eine hinausgegangen ist.
 */

const v = zahlungVerschieden;
const sortiert = (a: string, b: string) => (a < b ? { eine: a, andere: b } : { eine: b, andere: a });
const paarText = (a: string, b: string) => Object.values(sortiert(a, b)).join("|");

/** Schlüssel einer erzeugten Überweisung, wie ihn ihre Zeile in der Liste hatte */
export const postenSchluessel = (
  p: Pick<UeberweisungPosten, "documentId" | "payslipId" | "steuer" | "ueberweisungId" | "endToEndId"> & { art: UeberweisungPosten["art"] },
): string => {
  const id = { beleg: p.documentId, lohn: p.payslipId, steuer: p.steuer, frei: p.ueberweisungId, eigen: p.ueberweisungId }[p.art];
  return id ? `${p.art}:${id}` : `posten:${p.endToEndId}`;
};

/** Wovon jede dieser Zahlungen verschieden ist */
export async function verschiedenVon(q: Db | Tx, schluessel: readonly string[]): Promise<Map<string, string[]>> {
  if (schluessel.length === 0) return new Map();
  const alle = [...schluessel];
  const rows = await q
    .select({ eine: v.eine, andere: v.andere })
    .from(v)
    .where(or(inArray(v.eine, alle), inArray(v.andere, alle)));
  return new Map(alle.map((key) => [key, rows.flatMap((r) => (r.eine === key ? [r.andere] : r.andere === key ? [r.eine] : []))]));
}

/** Überweisungen außerhalb des Auftrags `ohne`, die jemand trotz einer dieser Zahlungen hinausgeschickt hat: Er kannte sie */
async function trotzdemHinaus(schluessel: readonly string[], ohne: string): Promise<[string, string][]> {
  const p = postenTabelle;
  const rows = await db
    .select({ endToEndId: p.endToEndId, bestaetigt: p.bestaetigt })
    .from(p)
    .where(sql`${p.bestaetigt} && array[${sql.join([...schluessel], sql`, `)}]::text[]`);
  if (rows.length === 0) return [];
  const posten = await ueberweisungPosten(sql`u.end_to_end_id in ${rows.map((r) => r.endToEndId)} and ${nichtAus(ohne)}`);
  return posten
    .filter((x) => !ohneZahlung(x))
    .flatMap((x) => rows.find((r) => r.endToEndId === x.endToEndId)!.bestaetigt.map((mit): [string, string] => [postenSchluessel(x), mit]));
}

/**
 * Ob jemand diese zwei schon als verschieden bestätigt hat. Vor dem Senden des Auftrags `ohne` zählt auch, dass die andere erst nach
 * ihm und trotz ihm hinausging.
 */
export async function bestaetigtVerschieden(schluessel: readonly string[], ohne?: string): Promise<(a: string, b: string) => boolean> {
  if (schluessel.length === 0) return () => false;
  const [gemerkt, danach] = await Promise.all([verschiedenVon(db, schluessel), ohne ? trotzdemHinaus(schluessel, ohne) : []]);
  const paare = new Set([...[...gemerkt].flatMap(([a, andere]) => andere.map((b) => paarText(a, b))), ...danach.map(([a, b]) => paarText(a, b))]);
  return (a, b) => paare.has(paarText(a, b));
}

export async function verschiedeneMerken(tx: Tx, actor: string, paare: readonly (readonly [string, string])[]): Promise<void> {
  const neue = new Map(paare.map(([a, b]) => [paarText(a, b), { ...sortiert(a, b), createdBy: actor }]));
  if (neue.size > 0)
    await tx
      .insert(v)
      .values([...neue.values()])
      .onConflictDoNothing();
}

/** Verworfen, zurückgenommen oder von der Bank abgelehnt: Vielleicht war es doch dieselbe Rechnung, die nächste Zahlung fragt wieder */
export async function verschiedeneVergessen(tx: Tx, schluessel: readonly string[]): Promise<void> {
  if (schluessel.length > 0) await tx.delete(v).where(or(inArray(v.eine, [...schluessel]), inArray(v.andere, [...schluessel])));
}
