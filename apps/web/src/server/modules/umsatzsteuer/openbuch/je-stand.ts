import { sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { jeFirma } from "../../../firmen/kontext.ts";
import { today } from "../../../today.ts";

interface Merker {
  stand: string;
  werte: Map<string, Promise<unknown>>;
}
const merker = jeFirma<Merker>(() => ({ stand: "", werte: new Map() }));

/**
 * Rechnet dasselbe nur einmal, solange niemand etwas speichert: Die Seite Liquidität braucht die Voranmeldung desselben Monats bis
 * zu dreimal, für die offenen Zeiträume, die Jahreserklärung und die Steuer-Rücklage, und jede liest das Journal des Monats. Der
 * Stand nennt alle Transaktionen, deren Änderungen eine neue Abfrage sähe (pg_current_snapshot, PostgreSQL 19, § 9.28.11); mit jeder
 * neuen, gleich in welcher Tabelle und auch in der Datenbank einer anderen Firma, fängt der Merker leer an. Jeder bekommt seine eigene Kopie des Ergebnisses.
 */
export async function jeStand<T>(schluessel: string, rechne: () => Promise<T>): Promise<T> {
  const [jetzt] = await db.execute<{ stand: string }>(sql`select pg_current_snapshot()::text as stand`);
  const stand = `${today()} ${jetzt!.stand}`;
  if (merker.stand !== stand) Object.assign(merker, { stand, werte: new Map() });
  const { werte } = merker;
  const gerechnet = (werte.get(schluessel) as Promise<T> | undefined) ?? rechne();
  werte.set(schluessel, gerechnet);
  try {
    return structuredClone(await gerechnet);
  } catch (error) {
    werte.delete(schluessel);
    throw error;
  }
}
