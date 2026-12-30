import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";
import { decrypt, encrypt } from "../../../crypto.ts";
import { db } from "../../../db/index.ts";
import { apiWiederholungen as t } from "../../../db/openbuch/api.ts";
import { UserError } from "../../../errors.ts";
import { fail, type ApiResult } from "../http.ts";

/*
 * Kopf Idempotency-Key bei POST: Reißt die Verbindung vor der Antwort ab, weiß ein Programm nicht, ob gebucht ist. Mit
 * demselben Schlüssel und derselben Anfrage bekommt es einen Tag lang die erste Antwort noch einmal, statt ein zweites Mal
 * zu buchen. Nach einer Absage (4xx) ist nichts geschrieben, derselbe Schlüssel geht wieder. Nach einem unerwarteten Fehler
 * weiß OpenBuch nicht, wie weit der Aufruf kam: Der Schlüssel bleibt verbraucht, und wer ihn wiederholt, soll erst nachsehen.
 * Antworten liegen verschlüsselt in der Datenbank, denn darin kann ein Geheimnis stehen, etwa das eines neuen Webhooks.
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

const UNBEKANNT =
  "Der erste Aufruf mit diesem Idempotency-Key ist abgebrochen, sein Ergebnis ist unbekannt. Prüf bitte, ob der Vorgang schon da ist, bevor du einen neuen Schlüssel nimmst.";

/** Absage, weil der erste Aufruf mit diesem Schlüssel abbrach */
export const istUnbekannt = (result: ApiResult) => !(result instanceof Response) && result.status === 409 && JSON.stringify(result.body).includes(UNBEKANNT);

interface Antwort {
  body: unknown;
  location: string | null;
}

const versiegelt = (antwort: Antwort) => encrypt(new TextEncoder().encode(JSON.stringify(antwort)));

/** null, wenn der Schlüssel der Installation inzwischen ein anderer ist */
function gelesen(antwort: Buffer): Antwort | null {
  try {
    return JSON.parse(decrypt(antwort).toString("utf8")) as Antwort;
  } catch {
    return null;
  }
}

async function bisherige(aufruf: Aufruf): Promise<ApiResult> {
  const [row] = await db.select().from(t).where(derAufruf(aufruf));
  if (!row) return fail("conflict", "Der Aufruf mit diesem Idempotency-Key ist gerade gescheitert. Schick ihn noch einmal.");
  if (row.anfrage !== aufruf.anfrage)
    return fail("unprocessable", "Diesen Idempotency-Key hast du schon für eine andere Anfrage benutzt. Nimm je Vorgang einen neuen.");
  if (row.status === null && Date.now() - row.createdAt.getTime() < LAUFZEIT_MS)
    return fail("conflict", "Der Aufruf mit diesem Idempotency-Key läuft noch.", { headers: { "Retry-After": "5" } });
  const antwort = row.antwort && gelesen(row.antwort);
  if (row.status === null || row.status >= 500 || !antwort) return fail("conflict", UNBEKANNT);
  return { status: row.status, body: antwort.body, headers: { ...(antwort.location ? { Location: antwort.location } : {}), "Idempotency-Replayed": "true" } };
}

/** Führt den Aufruf aus oder liefert die Antwort des ersten mit demselben Schlüssel */
export async function einmalig(aufruf: Aufruf, run: () => Promise<ApiResult>): Promise<ApiResult> {
  if (!GUELTIG.test(aufruf.schluessel)) return fail("validation_failed", "Idempotency-Key: 1 bis 200 druckbare ASCII-Zeichen ohne Leerzeichen.");
  const [neu] = await db.insert(t).values(aufruf).onConflictDoNothing().returning({ schluessel: t.schluessel });
  if (!neu) return bisherige(aufruf);
  const merken = (status: number, antwort: Antwort | null) =>
    db
      .update(t)
      .set({ status, antwort: antwort && versiegelt(antwort) })
      .where(derAufruf(aufruf));
  const result = await run().catch(async (error: unknown) => {
    // Eine Absage des Moduls hat nichts geschrieben, bei allem anderen ist offen, wie weit der Aufruf kam
    if (error instanceof UserError) await db.delete(t).where(derAufruf(aufruf));
    else await merken(500, null);
    throw error;
  });
  const datei = result instanceof Response || result.file !== undefined;
  if (result.status >= 500) await merken(500, null);
  else if (datei || result.status >= 300) await db.delete(t).where(derAufruf(aufruf));
  else await merken(result.status, { body: result.body ?? null, location: result.headers?.Location ?? null });
  return result;
}

/** Schlüssel, die älter als ein Tag sind, vergisst OpenBuch; läuft stündlich */
export async function schluesselAufraeumen(): Promise<number> {
  const geloescht = await db.delete(t).where(lt(t.createdAt, sql`now() - interval '1 day'`)).returning({ schluessel: t.schluessel });
  return geloescht.length;
}
