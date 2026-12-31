import { and, eq, inArray, sql } from "drizzle-orm";
import { BEREICH_LISTE, type Rechte, rechteLesen } from "../../openbuch/rechte/bereiche.ts";
import { isRolle } from "../../lib/rollen.ts";
import { invitationHash } from "../anmeldung.ts";
import { withActor } from "../db/actor.ts";
import { db, schema, type Tx } from "../db/index.ts";
import { mitarbeiterEinladungen, mitarbeiterZugang } from "../db/openbuch/mitarbeiter-zugang.ts";
import { openbuchEinladungen, openbuchRechte } from "../db/openbuch/rechte.ts";
import { gespeicherteRechte } from "./sitzung.ts";

/*
 * Rechte schreiben. Wer das darf, prüft vorher das Modul `zugang`; Einladung und SSO-Callback schreiben hier selbst, weil
 * Better Auth sie aufruft.
 */

/** Schreibt die Rechte eines Kontos, nur die Unterschiede; jede geänderte Zeile beendet per Trigger seine Sitzungen */
export async function schreibeRechte(tx: Tx, userId: string, alt: Rechte, neu: Rechte): Promise<void> {
  const weg = BEREICH_LISTE.filter((bereich) => alt[bereich] && !neu[bereich]);
  if (weg.length > 0) await tx.delete(openbuchRechte).where(and(eq(openbuchRechte.userId, userId), inArray(openbuchRechte.bereich, weg)));
  const geaendert = BEREICH_LISTE.flatMap((bereich) => (neu[bereich] && neu[bereich] !== alt[bereich] ? [{ userId, bereich, stufe: neu[bereich] }] : []));
  if (geaendert.length === 0) return;
  await tx
    .insert(openbuchRechte)
    .values(geaendert)
    .onConflictDoUpdate({ target: [openbuchRechte.userId, openbuchRechte.bereich], set: { stufe: sql`excluded.stufe`, geaendertAt: sql`now()` } });
}

/** Überträgt die Rechte der eingelösten Einladung auf das neue Konto. Schlägt es fehl, hat das Konto nur, was seine Rolle gibt */
export async function uebernehmeEinladungsrechte(token: string, userId: string): Promise<void> {
  const eingeloest = and(eq(schema.invitations.tokenHash, invitationHash(token)), eq(schema.invitations.userId, userId));
  const [unterlagen] = await db
    .select({ employeeId: mitarbeiterEinladungen.employeeId, bis: mitarbeiterEinladungen.bis })
    .from(schema.invitations)
    .innerJoin(mitarbeiterEinladungen, eq(mitarbeiterEinladungen.id, schema.invitations.id))
    .where(eingeloest);
  // Hat der Mitarbeiter inzwischen einen anderen Zugang, sieht dieser nichts
  if (unterlagen)
    await withActor("system:einladung", (tx) =>
      tx
        .insert(mitarbeiterZugang)
        .values({ id: userId, ...unterlagen })
        .onConflictDoNothing(),
    );
  const [einladung] = await db
    .select({ role: schema.invitations.role, rechte: openbuchEinladungen.rechte })
    .from(schema.invitations)
    .innerJoin(openbuchEinladungen, eq(openbuchEinladungen.id, schema.invitations.id))
    .where(eingeloest);
  if (!einladung) return;
  const rechte = rechteLesen(einladung.role, einladung.rechte);
  if (Object.keys(rechte).length > 0) await withActor("system:einladung", (tx) => schreibeRechte(tx, userId, {}, rechte));
}

/** SSO: Rechte aus den Gruppen, in der Transaktion des Callbacks und vor der neuen Sitzung */
export async function setzeSsoRechte(tx: Tx, userId: string, role: unknown, neu: Rechte): Promise<void> {
  if (!isRolle(role)) return;
  await schreibeRechte(tx, userId, await gespeicherteRechte(userId, "mitarbeiter", tx), rechteLesen(role, neu));
}
