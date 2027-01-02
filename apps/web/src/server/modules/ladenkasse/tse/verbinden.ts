import { max, eq } from "drizzle-orm";
import { encrypt, gespeicherterZugang, ZUGANG_UNLESBAR } from "../../../crypto.ts";
import { db } from "../../../db/index.ts";
import { type ladenkasseTse, ladenkasseTseSchritte } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { epsonVerbindung, type EpsonZugang } from "./epson.ts";
import { fiskalyVerbindung } from "./fiskaly.ts";
import type { FiskalyZugang } from "./fiskaly-http.ts";
import type { TseVerbindung } from "./schnittstelle.ts";

export type TseRow = typeof ladenkasseTse.$inferSelect;

export const versiegle = (zugang: object): Buffer => encrypt(new TextEncoder().encode(JSON.stringify(zugang)));

export function oeffne<T>(row: Pick<TseRow, "ciphertext">): T {
  const text = gespeicherterZugang(row.ciphertext);
  if (text === null) throw new LadenkasseError(ZUGANG_UNLESBAR);
  return JSON.parse(text) as T;
}

/** Uhr, die bei `jetzt` beginnt und von da an weiterläuft */
export function laufendeUhr(jetzt: Date): () => Date {
  const versatz = jetzt.getTime() - Date.now();
  return () => new Date(Date.now() + versatz);
}

async function letzteZeit(tseId: string): Promise<Date | null> {
  const s = ladenkasseTseSchritte;
  const [row] = await db
    .select({ zeit: max(s.zeit) })
    .from(s)
    .where(eq(s.tseId, tseId));
  return row?.zeit ?? null;
}

export interface Verbindungsoptionen {
  /** Kommt von dem, der gerade vor der TSE im Drucker sitzt; OpenBuch speichert sie nicht */
  adminPin?: string;
  uhr?: () => Date;
}

/** Verbindung zur TSE dieser Zeile. Ein unlesbarer Zugang ist kein Ausfall der TSE: Dann verkauft die Kasse nicht */
export function verbindungZu(row: TseRow, { adminPin, uhr = () => new Date() }: Verbindungsoptionen = {}): TseVerbindung {
  if ("tssId" in row.angaben) return fiskalyVerbindung(oeffne<FiskalyZugang>(row), row.angaben.tssId);
  return epsonVerbindung(row.angaben, oeffne<EpsonZugang>(row), {
    erwartet: row.seriennummer,
    adminPin: adminPin || undefined,
    zeitgeber: { uhr, letzteZeit: () => letzteZeit(row.id) },
  });
}
