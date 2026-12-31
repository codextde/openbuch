import { inArray, or } from "drizzle-orm";
import { db, type Tx } from "../../db/index.ts";
import { zahlungVerschieden } from "../../db/openbuch/zahlungen.ts";
import type { UeberweisungPosten } from "./posten.ts";

/*
 * „Trotzdem überweisen“ heißt: Diese zwei Zahlungen sehen nur gleich aus. Gemerkt wird das Paar und nicht der Hinweis, denn dessen
 * Wortlaut ändert sich, sobald die erste hinausgegangen ist. So lässt sich jeder Auftrag eines Klicks danach auch senden.
 */

const v = zahlungVerschieden;
const sortiert = (a: string, b: string) => (a < b ? { eine: a, andere: b } : { eine: b, andere: a });

/** Schlüssel einer erzeugten Überweisung, wie ihn ihre Zeile in der Liste hatte */
export const postenSchluessel = (p: Pick<UeberweisungPosten, "art" | "documentId" | "payslipId" | "steuer" | "ueberweisungId" | "endToEndId">): string => {
  const id = { beleg: p.documentId, lohn: p.payslipId, steuer: p.steuer, frei: p.ueberweisungId, eigen: p.ueberweisungId }[p.art];
  return id ? `${p.art}:${id}` : `posten:${p.endToEndId}`;
};

/** Ob jemand diese zwei schon als verschieden bestätigt hat */
export async function bestaetigtVerschieden(schluessel: readonly string[]): Promise<(a: string, b: string) => boolean> {
  const alle = [...schluessel];
  const rows =
    alle.length > 0
      ? await db
          .select()
          .from(v)
          .where(or(inArray(v.eine, alle), inArray(v.andere, alle)))
      : [];
  const paare = new Set(rows.map((r) => `${r.eine}|${r.andere}`));
  return (a, b) => {
    const { eine, andere } = sortiert(a, b);
    return paare.has(`${eine}|${andere}`);
  };
}

export async function verschiedeneMerken(tx: Tx, actor: string, zeilen: readonly { key: string; paare?: readonly string[] }[]): Promise<void> {
  const paare = new Map(
    zeilen.flatMap(({ key, paare: andere = [] }) => andere.map((x) => [`${key}|${x}`, { ...sortiert(key, x), createdBy: actor }] as const)),
  );
  if (paare.size > 0)
    await tx
      .insert(v)
      .values([...paare.values()])
      .onConflictDoNothing();
}
