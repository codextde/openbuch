import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { PASSWORT_BEKANNT, PASSWORT_ERRATBAR } from "../lib/passwort.ts";
import { erratbar, haeufig } from "./passwort-liste.ts";
import { withActor } from "./db/actor.ts";
import { db } from "./db/index.ts";
import { openbuchSicherheit } from "./db/openbuch/protokoll.ts";
import { UserError } from "./errors.ts";
import { fehlertext } from "./fehlertext.ts";

/*
 * Neue Passwörter gegen bekannte prüfen (NIST SP 800-63B-4, Abschnitt 3.1.1.2): ohne Netz (passwort-liste.ts) und, wenn ein
 * Inhaber es einschaltet, gegen die Datenlecks bei Have I Been Pwned.
 */

const ABRUF_MS = 3000;

/** Have I Been Pwned bekommt nur die ersten fünf Zeichen des SHA-1 (k-Anonymität). Ist der Dienst nicht erreichbar, zählt er nicht */
export async function inDatenleck(passwort: string, abruf: typeof fetch = fetch): Promise<boolean> {
  const hash = createHash("sha1").update(passwort).digest("hex").toUpperCase();
  try {
    const antwort = await abruf(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true", "User-Agent": "OpenBuch" },
      signal: AbortSignal.timeout(ABRUF_MS),
      redirect: "error",
    });
    if (!antwort.ok) throw new Error(`HTTP ${antwort.status}`);
    return (await antwort.text()).split(/\r?\n/).some((zeile) => {
      const [rest, anzahl] = zeile.split(":");
      return rest === hash.slice(5) && Number(anzahl) > 0;
    });
  } catch (error) {
    console.warn(`Prüfung auf Datenlecks nicht möglich: ${fehlertext(error)}`);
    return false;
  }
}

export async function prueftOnline(): Promise<boolean> {
  const [zeile] = await db.select({ an: openbuchSicherheit.passwortOnline }).from(openbuchSicherheit).where(eq(openbuchSicherheit.id, 1));
  return zeile?.an ?? false;
}

export async function setzeOnlinePruefung(actor: string, an: boolean): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(openbuchSicherheit)
      .values({ id: 1, passwortOnline: an })
      .onConflictDoUpdate({ target: openbuchSicherheit.id, set: { passwortOnline: an } }),
  );
}

/** Warum ein neues Passwort nicht geht, oder null; `angaben` sind Name und E-Mail des Kontos */
export async function passwortProblem(passwort: string, angaben: readonly string[] = []): Promise<string | null> {
  if (erratbar(passwort, angaben)) return PASSWORT_ERRATBAR;
  if (haeufig(passwort)) return PASSWORT_BEKANNT;
  if ((await prueftOnline()) && (await inDatenleck(passwort.normalize("NFKC")))) return PASSWORT_BEKANNT;
  return null;
}

export async function verlangeNeuesPasswort(passwort: string, angaben: readonly string[]): Promise<void> {
  const problem = await passwortProblem(passwort, angaben);
  if (problem) throw new UserError(problem);
}
