import { and, eq } from "drizzle-orm";
import { db, type Tx } from "../../../db/index.ts";
import { type DatevUmgebung, datevStapelbuchungen } from "../../../db/openbuch/datev-verbindung.ts";
import { DatevError } from "./konto.ts";

/*
 * Welche Buchung schon bei DATEV ist. Eine Übertragung beansprucht ihre Buchungen in der Transaktion, die sie anlegt; der Schlüssel
 * auf Umgebung, Mandant und Buchung lässt eine zweite nicht zu. Frei wird eine Buchung nur, wenn DATEV sie sicher nicht hat.
 */

const s = datevStapelbuchungen;
/** Mehr Parameter nimmt PostgreSQL je Anweisung nicht an, mit Abstand */
const JE_ANWEISUNG = 5_000;

export interface Ziel {
  umgebung: DatevUmgebung;
  mandant: string;
}

/** `uebertragungId` null: auf anderem Weg übergeben */
export async function beanspruche(tx: Tx, { umgebung, mandant }: Ziel, buchungen: readonly string[], uebertragungId: string | null): Promise<void> {
  const teile = Array.from({ length: Math.ceil(buchungen.length / JE_ANWEISUNG) }, (_, i) => buchungen.slice(i * JE_ANWEISUNG, (i + 1) * JE_ANWEISUNG));
  for (const teil of teile) {
    const neu = await tx
      .insert(s)
      .values(teil.map((buchungId) => ({ umgebung, mandant, buchungId, uebertragungId })))
      .onConflictDoNothing()
      .returning({ id: s.id });
    if (neu.length !== teil.length) throw new DatevError("Der Stand hat sich geändert. Lade die Seite neu.");
  }
}

export async function gibFrei(tx: Tx, uebertragungId: string): Promise<void> {
  await tx.delete(s).where(eq(s.uebertragungId, uebertragungId));
}

/** Je Buchung, mit welcher Übertragung sie ging; null = auf anderem Weg übergeben */
export async function uebergebene({ umgebung, mandant }: Ziel, q: typeof db | Tx = db): Promise<Map<string, string | null>> {
  const zeilen = await q
    .select({ buchungId: s.buchungId, uebertragungId: s.uebertragungId })
    .from(s)
    .where(and(eq(s.umgebung, umgebung), eq(s.mandant, mandant)));
  return new Map(zeilen.map((z) => [z.buchungId, z.uebertragungId]));
}
