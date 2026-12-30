import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../crypto.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { paymentProviders, type Zahlungsanbieter, ZAHLUNGSANBIETER } from "../../db/openbuch/online-zahlung.ts";
import { UserError } from "../../errors.ts";
import { fehlertext } from "../../fehlertext.ts";
import { ZAHL_ADAPTER } from "./anbieter.ts";

/*
 * Zugänge zu den Konten des Nutzers bei den Zahlungsdienstleistern. Der Zugang liegt verschlüsselt in ciphertext und geht nie an
 * den Browser zurück; die Seite zeigt nur Kennung, Name und die letzten Zeichen.
 */

type Row = typeof paymentProviders.$inferSelect;

export interface Zugang {
  row: Row;
  adapter: (typeof ZAHL_ADAPTER)[Zahlungsanbieter];
  zugang: unknown;
}

export const zugangSchema = z.object({ provider: z.enum(ZAHLUNGSANBIETER), eingabe: z.record(z.string(), z.string().max(500)) });

async function zeile(provider: Zahlungsanbieter): Promise<Row | undefined> {
  const [row] = await db.select().from(paymentProviders).where(eq(paymentProviders.provider, provider));
  return row;
}

/** Der Zugang zum Anbieter; null, wenn er nicht verbunden ist */
export async function ladeZugang(provider: Zahlungsanbieter): Promise<Zugang | null> {
  const row = await zeile(provider);
  if (!row) return null;
  const text = gespeicherterZugang(row.ciphertext);
  if (text === null) throw new UserError(ZUGANG_UNLESBAR);
  const adapter = ZAHL_ADAPTER[provider];
  return { row, adapter, zugang: adapter.zugangLesen(text) };
}

/** Prüft den Zugang beim Anbieter und speichert ihn; leere Felder behalten ihren Wert */
export async function speichereZugang(actor: string, input: z.input<typeof zugangSchema>): Promise<void> {
  const { provider, eingabe } = zugangSchema.parse(input);
  const adapter = ZAHL_ADAPTER[provider];
  const row = await zeile(provider);
  const text = row && gespeicherterZugang(row.ciphertext);
  const zugang = adapter.zugangAus(eingabe, text ? adapter.zugangLesen(text) : null);
  const konto = await adapter.pruefen(zugang);
  const werte = { ...konto, ciphertext: encrypt(new TextEncoder().encode(JSON.stringify(zugang))) };
  const jetzt = sql`now()`;
  await withActor(actor, (tx) =>
    tx
      .insert(paymentProviders)
      .values({ provider, ...werte })
      .onConflictDoUpdate({ target: paymentProviders.provider, set: { ...werte, lastError: "", lastErrorAt: null, checkedAt: jetzt, updatedAt: jetzt } }),
  );
}

/** Fragt den Anbieter noch einmal, etwa nach geänderten Rechten oder Zahlungsarten */
export async function pruefeZugang(actor: string, provider: Zahlungsanbieter): Promise<void> {
  const zugang = await ladeZugang(provider);
  if (!zugang) throw new UserError("Der Anbieter ist nicht mehr verbunden.");
  try {
    const { accountId, accountName, methods, notes } = await zugang.adapter.pruefen(zugang.zugang);
    if (accountId !== zugang.row.accountId) throw new UserError("Der Zugang gehört inzwischen zu einem anderen Konto. Trag ihn neu ein.");
    const jetzt = sql`now()`;
    await withActor(actor, (tx) =>
      tx
        .update(paymentProviders)
        .set({ accountName, methods, notes, lastError: "", lastErrorAt: null, checkedAt: jetzt, updatedAt: jetzt })
        .where(eq(paymentProviders.provider, provider)),
    );
  } catch (error) {
    await merkeFehler(provider, error);
    throw error;
  }
}

/** Der letzte Fehler steht an der Verbindung, damit ihn der Nutzer sieht und nicht nur sein Kunde */
export async function merkeFehler(provider: Zahlungsanbieter, error: unknown): Promise<void> {
  const lastError = fehlertext(error).slice(0, 500);
  await withActor("system:online-zahlung", (tx) =>
    tx.update(paymentProviders).set({ lastError, lastErrorAt: sql`now()` }).where(eq(paymentProviders.provider, provider)),
  );
}

/** Entfernt den Zugang; begonnene und bezahlte Zahlungen bleiben im Verlauf */
export async function entferneZugang(actor: string, provider: Zahlungsanbieter): Promise<void> {
  await withActor(actor, (tx) => tx.delete(paymentProviders).where(eq(paymentProviders.provider, provider)));
}

export interface AnbieterAnsicht {
  provider: Zahlungsanbieter;
  name: string;
  link: { url: string; text: string };
  anleitung: string;
  felder: { name: string; label: string; hint: string; optional: boolean }[];
  verbindung:
    | (Pick<Row, "accountId" | "accountName" | "keyHint" | "methods" | "notes" | "checkedAt" | "lastError" | "lastErrorAt" | "createdAt"> & {
        meldungen: boolean;
        unlesbar: boolean;
        /** Abruf der Umsätze desselben Kontos (zahlungsdienstleister); ohne ihn bucht OpenBuch die Zahlungen nicht selbst */
        abruf: boolean;
      })
    | null;
}

/** Alle Anbieter für die Einstellungen, die verbundenen mit ihrem Stand */
export async function anbieterUebersicht(): Promise<AnbieterAnsicht[]> {
  const c = schema.pspConnections;
  const [rows, abrufe] = await Promise.all([
    db.select().from(paymentProviders).orderBy(asc(paymentProviders.createdAt)),
    db.select({ provider: c.provider, accountId: c.accountId }).from(c),
  ]);
  return ZAHLUNGSANBIETER.map((provider) => {
    const { name, link, anleitung, felder, meldungen, zugangLesen } = ZAHL_ADAPTER[provider];
    const row = rows.find((r) => r.provider === provider);
    const text = row && gespeicherterZugang(row.ciphertext);
    return {
      provider,
      name,
      link,
      anleitung,
      felder: felder.map(({ optional, ...feld }) => ({ ...feld, optional: optional ?? false })),
      verbindung: row
        ? {
            accountId: row.accountId,
            accountName: row.accountName,
            keyHint: row.keyHint,
            methods: row.methods,
            notes: row.notes,
            checkedAt: row.checkedAt,
            lastError: row.lastError,
            lastErrorAt: row.lastErrorAt,
            createdAt: row.createdAt,
            meldungen: Boolean(text) && meldungen(zugangLesen(text!)),
            unlesbar: text === null,
            abruf: abrufe.some((a) => a.provider === provider && (provider === "mollie" || a.accountId === row.accountId)),
          }
        : null,
    };
  });
}

/** Verbundene Anbieter für die Seite des Kunden */
export async function verbundeneAnbieter() {
  const rows = await db
    .select({ provider: paymentProviders.provider, methods: paymentProviders.methods })
    .from(paymentProviders)
    .orderBy(asc(paymentProviders.createdAt));
  return rows.map((row) => ({ ...row, name: ZAHL_ADAPTER[row.provider].name }));
}
