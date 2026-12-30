import { and, inArray } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { aufgaben } from "../../db/openbuch/kontaktpflege.ts";
import { sichtbareAufgaben } from "../../rechte/aufgaben-sicht.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";

/** Nur Meldungen zu Aufgaben tragen diesen Pfad: neue Aufgabe, Erinnerung und Kommentar */
const AUFGABE = /^\/aufgaben\?aufgabe=([0-9a-f-]{36})$/;
const aufgabeVon = (pfad: string): string | null => AUFGABE.exec(pfad)?.[1] ?? null;

/**
 * Was jemand von seinen Meldungen heute noch sehen darf. Wer ein Recht verliert, dem fehlen die Seiten dazu; eine Aufgabe sieht
 * er auch dann nicht mehr, wenn sie an jemand anderen geht oder gelöscht ist.
 */
export async function nurSichtbare<T extends { pfad: string }>(wer: Betrachter, meldungen: readonly T[]): Promise<T[]> {
  const offen = meldungen.filter(({ pfad }) => wer.oeffnet(pfad));
  const ids = [...new Set(offen.flatMap(({ pfad }) => aufgabeVon(pfad) ?? []))];
  if (ids.length === 0) return offen;
  const zeilen = await db
    .select({ id: aufgaben.id })
    .from(aufgaben)
    .where(and(inArray(aufgaben.id, ids), sichtbareAufgaben(wer)));
  const sichtbar = new Set(zeilen.map(({ id }) => id));
  return offen.filter(({ pfad }) => {
    const id = aufgabeVon(pfad);
    return id === null || sichtbar.has(id);
  });
}
