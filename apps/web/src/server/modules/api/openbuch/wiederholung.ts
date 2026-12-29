import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { db } from "../../../db/index.ts";
import { apiWiederholungen as t } from "../../../db/openbuch/api.ts";
import { fail, type ApiResult } from "../http.ts";

/*
 * Kopf Idempotency-Key bei POST: Reißt die Verbindung vor der Antwort ab, weiß ein Programm nicht, ob gebucht ist. Mit
 * demselben Schlüssel und derselben Anfrage bekommt es einen Tag lang die erste Antwort noch einmal, statt ein zweites Mal
 * zu buchen. Fehler werden nicht gemerkt: Nach ihnen ist nichts geschrieben, derselbe Schlüssel geht wieder.
 */

export const SCHLUESSEL_KOPF = "Idempotency-Key";
const GUELTIG = /^[\x21-\x7e]{1,200}$/;
/** Länger läuft kein Aufruf; danach ist der Server mittendrin ausgefallen und das Ergebnis unbekannt */
const LAUFZEIT_MS = 10 * 60_000;

interface Aufruf {
  tokenId: string;
  schluessel: string;
  anfrage: string;
}

/** Woran OpenBuch dieselbe Anfrage erkennt; Dateien zählen mit ihrem Inhalt */
export async function fingerabdruck(method: string, path: string, body: unknown): Promise<string> {
  const hash = createHash("sha256").update(`${method} ${path}\n`);
  if (typeof body !== "object" || body === null) return hash.update(JSON.stringify(body) ?? "").digest("hex");
  for (const [feld, wert] of Object.entries(body)) {
    hash.update(`${feld}=`);
    hash.update(wert instanceof File ? new Uint8Array(await wert.arrayBuffer()) : `${JSON.stringify(wert)}\n`);
  }
  return hash.digest("hex");
}

const derAufruf = ({ tokenId, schluessel }: Aufruf) => and(eq(t.tokenId, tokenId), eq(t.schluessel, schluessel));

async function bisherige(aufruf: Aufruf): Promise<ApiResult> {
  const [row] = await db.select().from(t).where(derAufruf(aufruf));
  if (!row) return fail("conflict", "Der Aufruf mit diesem Idempotency-Key ist gerade gescheitert. Schick ihn noch einmal.");
  if (row.anfrage !== aufruf.anfrage)
    return fail("unprocessable", "Diesen Idempotency-Key hast du schon für eine andere Anfrage benutzt. Nimm je Vorgang einen neuen.");
  if (row.status !== null) {
    return { status: row.status, body: row.antwort, headers: { ...(row.location ? { Location: row.location } : {}), "Idempotency-Replayed": "true" } };
  }
  return Date.now() - row.createdAt.getTime() < LAUFZEIT_MS
    ? fail("conflict", "Der Aufruf mit diesem Idempotency-Key läuft noch.", { headers: { "Retry-After": "5" } })
    : fail(
        "conflict",
        "Der erste Aufruf mit diesem Idempotency-Key ist ohne Ergebnis abgebrochen. Prüf, ob der Vorgang schon da ist, bevor du einen neuen Schlüssel nimmst.",
      );
}

/** Führt den Aufruf aus oder liefert die Antwort des ersten mit demselben Schlüssel */
export async function einmalig(aufruf: Aufruf, run: () => Promise<ApiResult>): Promise<ApiResult> {
  if (!GUELTIG.test(aufruf.schluessel)) return fail("validation_failed", "Idempotency-Key: 1 bis 200 druckbare ASCII-Zeichen ohne Leerzeichen.");
  await db.delete(t).where(lt(t.createdAt, sql`now() - interval '1 day'`));
  const [neu] = await db.insert(t).values(aufruf).onConflictDoNothing().returning({ schluessel: t.schluessel });
  if (!neu) return bisherige(aufruf);
  const vergessen = () => db.delete(t).where(derAufruf(aufruf));
  try {
    const result = await run();
    if (result instanceof Response || result.file || result.status >= 300) await vergessen();
    else
      await db
        .update(t)
        .set({ status: result.status, antwort: result.body ?? null, location: result.headers?.Location ?? null })
        .where(derAufruf(aufruf));
    return result;
  } catch (error) {
    await vergessen();
    throw error;
  }
}
