import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, type Tx } from "../../../db/index.ts";
import { datevBelege, type DatevUmgebung, datevStapelbuchungen, datevUebertragungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";

/*
 * Welche Buchung schon bei DATEV ist. Die Tabelle hält nur fest, welche Buchungen in welcher Übertragung stehen; der Stand einer Buchung
 * folgt aus dem ihrer Übertragungen. Taucht ein verloren geglaubter Stapel nach Tagen doch auf, stimmt er damit von selbst wieder.
 */

const s = datevStapelbuchungen;
const u = datevUebertragungen;
const b = datevBelege;
/** Mehr Parameter nimmt PostgreSQL je Anweisung nicht an, mit Abstand */
const JE_ANWEISUNG = 5_000;

export interface Ziel {
  umgebung: DatevUmgebung;
  mandant: string;
}

/**
 * - `unterwegs`: in einer laufenden Übertragung
 * - `ungewiss`: DATEV gab keine klare Antwort
 * - `bewiesen`: DATEV hat den Auftrag fertig, mit unserer Kennung und unserer Zahl Buchungssätze
 * - `bestaetigt`: Ein Mensch sagt, dass die Kanzlei sie hat
 *
 * Ohne Eintrag ist eine Buchung frei.
 */
export interface Vergabe {
  stand: "unterwegs" | "ungewiss" | "bewiesen" | "bestaetigt";
  /** Ob der Stapel auf ihr Belegbild verweist; null = nicht gebaut oder ohne Stapel */
  mitVerweis: boolean | null;
  /** Wer sie zuletzt von Hand bestätigt hat; steht auch neben einem Beweis, dann hat die Kanzlei sie vielleicht zweimal */
  von: string | null;
  am: Date | null;
}

const STAND: Partial<Record<Uebertragungsstand, Vergabe["stand"]>> = {
  ...({ belege: "unterwegs", stapel: "unterwegs", uebergabe: "unterwegs", pruefung: "unterwegs" } as const),
  ...({ ungewiss: "ungewiss", uebertragen: "bewiesen", bestaetigt: "bestaetigt" } as const),
};
/** Steht eine Buchung in mehreren, zählt der erste von diesen */
const RANG = ["unterwegs", "ungewiss", "bewiesen", "bestaetigt"] as const;

const inTeilen = (buchungen: readonly string[]) =>
  Array.from({ length: Math.ceil(buchungen.length / JE_ANWEISUNG) }, (_, i) => buchungen.slice(i * JE_ANWEISUNG, (i + 1) * JE_ANWEISUNG));

const eintragen = async (tx: Tx, { umgebung, mandant }: Ziel, buchungen: readonly string[], werte: Partial<typeof s.$inferInsert>) => {
  for (const teil of inTeilen(buchungen))
    await tx
      .insert(s)
      .values(teil.map((buchungId) => ({ umgebung, mandant, buchungId, ...werte })))
      .onConflictDoNothing();
};

export const nimmAuf = (tx: Tx, ziel: Ziel, buchungen: readonly string[], uebertragungId: string) => eintragen(tx, ziel, buchungen, { uebertragungId });

/** Auf anderem Weg übergeben, sagt diese Person */
export const vermerke = (tx: Tx, ziel: Ziel, buchungen: readonly string[], bestaetigtVon: string, bestaetigtAm: Date) =>
  eintragen(tx, ziel, buchungen, { bestaetigtVon, bestaetigtAm });

const diese = ({ umgebung, mandant }: Ziel) => and(eq(s.umgebung, umgebung), eq(s.mandant, mandant));
const unterDiesen = (buchungen: readonly string[]) => sql`${s.buchungId} = any(${sql.param([...buchungen])}::uuid[])`;

/** Der Monat geht noch einmal ganz hinaus: Was ein Mensch zu seinen Buchungen und ihren Verknüpfungen vermerkt hat, gilt dann nicht mehr */
export async function nimmVermerkeZurueck(tx: Tx, ziel: Ziel, { buchungen, quellen }: { buchungen: readonly string[]; quellen: readonly string[] }) {
  await tx.delete(s).where(and(diese(ziel), isNull(s.uebertragungId), unterDiesen(buchungen)));
  const verknuepft = and(eq(b.umgebung, ziel.umgebung), eq(b.mandant, ziel.mandant), eq(b.status, "gesendet"), isNotNull(b.bestaetigtVon));
  await tx
    .update(b)
    .set({ bestaetigtVon: null, bestaetigtAm: null })
    .where(and(verknuepft, sql`${b.quelleId} = any(${sql.param([...quellen])}::uuid[])`));
}

/** Hält mit dem fertigen Stapel fest, welche seiner Buchungen auf ihr Belegbild verweisen */
export const merkeVerweise = (tx: Tx, uebertragungId: string, mitVerweis: readonly string[]) =>
  tx
    .update(s)
    .set({ mitVerweis: unterDiesen(mitVerweis) })
    .where(eq(s.uebertragungId, uebertragungId));

export async function buchungenVon(uebertragungId: string, q: typeof db | Tx = db): Promise<Set<string>> {
  const zeilen = await q.select({ id: s.buchungId }).from(s).where(eq(s.uebertragungId, uebertragungId));
  return new Set(zeilen.map((z) => z.id));
}

/** Jede vergebene Buchung mit ihrem Stand */
export async function vergaben(ziel: Ziel, q: typeof db | Tx = db): Promise<Map<string, Vergabe>> {
  const zeilen = await q
    .select({
      ...{ buchungId: s.buchungId, uebertragungId: s.uebertragungId, mitVerweis: s.mitVerweis, status: u.status },
      von: sql<string | null>`coalesce(${s.bestaetigtVon}, ${u.entschiedenVon})`,
      am: sql<Date | null>`coalesce(${s.bestaetigtAm}, ${u.entschiedenAm})`.mapWith(u.entschiedenAm),
    })
    .from(s)
    .leftJoin(u, eq(u.id, s.uebertragungId))
    .where(diese(ziel));
  const ergebnis = new Map<string, Vergabe>();
  for (const { buchungId, uebertragungId, status, ...rest } of zeilen) {
    const stand = uebertragungId === null ? "bestaetigt" : STAND[status!];
    const bisher = ergebnis.get(buchungId);
    if (!stand) continue;
    const gilt = !bisher || RANG.indexOf(stand) < RANG.indexOf(bisher.stand) ? { stand, ...rest } : bisher;
    const { von, am } = rest.von ? rest : (bisher ?? rest);
    ergebnis.set(buchungId, { ...gilt, von, am });
  }
  return ergebnis;
}
