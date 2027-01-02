import { and, eq, sql } from "drizzle-orm";
import { db, type Tx } from "../../../db/index.ts";
import { type DatevUmgebung, datevStapelbuchungen } from "../../../db/openbuch/datev-verbindung.ts";
import { DatevError } from "./konto.ts";

/*
 * Welche Buchung schon bei DATEV ist. Eine Übertragung beansprucht ihre Buchungen in der Transaktion, die sie anlegt; der Schlüssel
 * auf Umgebung, Mandant und Buchung lässt eine zweite nicht zu. Frei wird eine Buchung nur, wenn DATEV sie sicher nicht hat, und geht
 * der ganze Monat noch einmal hinaus, wechselt sie zur neuen Übertragung. Die alte hat danach keine mehr, die sie freigeben könnte.
 */

const s = datevStapelbuchungen;
/** Mehr Parameter nimmt PostgreSQL je Anweisung nicht an, mit Abstand */
const JE_ANWEISUNG = 5_000;

export interface Ziel {
  umgebung: DatevUmgebung;
  mandant: string;
}

const inTeilen = (buchungen: readonly string[]) =>
  Array.from({ length: Math.ceil(buchungen.length / JE_ANWEISUNG) }, (_, i) => buchungen.slice(i * JE_ANWEISUNG, (i + 1) * JE_ANWEISUNG));

/** `uebertragungId` null: auf anderem Weg übergeben */
export async function beanspruche(tx: Tx, { umgebung, mandant }: Ziel, buchungen: readonly string[], uebertragungId: string | null): Promise<void> {
  for (const teil of inTeilen(buchungen)) {
    const neu = await tx
      .insert(s)
      .values(teil.map((buchungId) => ({ umgebung, mandant, buchungId, uebertragungId })))
      .onConflictDoNothing()
      .returning({ id: s.id });
    if (neu.length !== teil.length) throw new DatevError("Der Stand hat sich geändert. Lade die Seite neu.");
  }
}

/** Alle diese Buchungen gehören danach dieser Übertragung, auch die einer früheren */
export async function uebernimm(tx: Tx, { umgebung, mandant }: Ziel, buchungen: readonly string[], uebertragungId: string): Promise<void> {
  for (const teil of inTeilen(buchungen)) {
    await tx
      .insert(s)
      .values(teil.map((buchungId) => ({ umgebung, mandant, buchungId, uebertragungId })))
      .onConflictDoUpdate({ target: [s.umgebung, s.mandant, s.buchungId], set: { uebertragungId, mitVerweis: null } });
  }
}

/** Hält mit dem fertigen Stapel fest, welche seiner Buchungen auf ihr Belegbild verweisen */
export async function merkeVerweise(tx: Tx, uebertragungId: string, mitVerweis: readonly string[]): Promise<void> {
  await tx
    .update(s)
    .set({ mitVerweis: sql`${s.buchungId} = any(${sql.param([...mitVerweis])}::uuid[])` })
    .where(eq(s.uebertragungId, uebertragungId));
}

export async function gibFrei(tx: Tx, uebertragungId: string): Promise<void> {
  await tx.delete(s).where(eq(s.uebertragungId, uebertragungId));
}

export interface Vergabe {
  /** null = auf anderem Weg übergeben */
  uebertragungId: string | null;
  /** null = der Stapel ist noch nicht gebaut */
  mitVerweis: boolean | null;
}

/** Je vergebener Buchung, mit welcher Übertragung sie geht oder ging */
export async function uebergebene({ umgebung, mandant }: Ziel, q: typeof db | Tx = db): Promise<Map<string, Vergabe>> {
  const zeilen = await q
    .select({ buchungId: s.buchungId, uebertragungId: s.uebertragungId, mitVerweis: s.mitVerweis })
    .from(s)
    .where(and(eq(s.umgebung, umgebung), eq(s.mandant, mandant)));
  return new Map(zeilen.map(({ buchungId, ...vergabe }) => [buchungId, vergabe]));
}
