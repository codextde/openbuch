import { randomBytes } from "node:crypto";
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { invitationHash } from "../anmeldung.ts";
import { withActor } from "../db/actor.ts";
import { db, schema, type Tx } from "../db/index.ts";
import { openbuchZweitadressen } from "../db/openbuch/konto.ts";
import { UserError } from "../errors.ts";
import { alleLinksVerfallenLassen, verfallenLassen } from "../konto-link-verfall.ts";
import { GESTOERT, wennErreichbar } from "./erreichbar.ts";
import { type Firma, HAUPTFIRMA, inZentrale, mehrereFirmen } from "./kontext.ts";
import { alleEintraege } from "./verzeichnis.ts";

/*
 * Solange jemand nur in einer Firma ist, darf deren Inhaber ihm über einen Link ein neues Passwort geben. Ab der zweiten Firma
 * öffnet derselbe Zugang auch fremde Bücher und gehört nur noch der Person: Vorher endet, was der Inhaber in der Hand hat
 * (offene Links) oder hineingelegt haben kann, als er selbst mit so einem Link oder seiner Einladung angemeldet war (Passwort,
 * Passkeys, zweite Adresse).
 */

const { passwordResetLinks: links } = schema;
const LINK_MINUTEN = 60;
/** Daran erkennt passwort-link.ts den eigenen Link: Nur ihn löst auch ein Inhaber ein */
export const EIGENER_LINK = "eigen-";

/** Sperrt die Zeile des Zugangs in der Zentrale: Ein neuer Link, das Einlösen und die nächste Firma laufen so nacheinander */
export const zugangSperren = (tx: Tx, userId: string) => tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, userId)).for("update");

/** Kein Link von vorher gilt mehr, auch nicht der zurück zur alten Anmeldeadresse */
export async function alleLinksBeenden(tx: Tx, userId: string): Promise<void> {
  await alleLinksVerfallenLassen(tx, userId);
  await verfallenLassen(tx, userId, "email-zurueck");
}

/** Links von Inhabern für diesen Zugang und die, die er selbst für andere erzeugt hat; `alle` nimmt auch seine eigenen mit */
export async function linksZurueckziehen(actor: string, userId: string, alle = false): Promise<void> {
  if (!mehrereFirmen()) return;
  await inZentrale(() =>
    withActor(actor, async (tx) => {
      await tx
        .update(links)
        .set({ revokedAt: sql`now()` })
        .where(and(or(eq(links.userId, userId), eq(links.createdBy, userId)), isNull(links.redeemedAt), isNull(links.revokedAt)));
      if (alle) await alleLinksVerfallenLassen(tx, userId);
    }),
  );
}

/** Wo Einladungen stehen, auch die einer archivierten Firma */
const einladendeFirmen = async (): Promise<Firma[]> =>
  mehrereFirmen() ? (await alleEintraege()).filter(({ stand }) => stand === "aktiv" || stand === "archiviert") : [HAUPTFIRMA];

/** Ob der Zugang erst mit einer Einladung entstand. Sie stehen je Firma; antwortet eine nicht, zählt der vorsichtige Fall */
async function ausEinladung(tx: Tx, userId: string): Promise<boolean> {
  const { user, invitations } = schema;
  const [konto] = await tx.select({ seit: user.createdAt }).from(user).where(eq(user.id, userId));
  if (!konto) return false;
  const vorher = and(eq(invitations.userId, userId), lte(invitations.createdAt, konto.seit));
  const jeFirma = await Promise.all(
    (await einladendeFirmen()).map((firma) => wennErreichbar(firma, () => db.select({ id: invitations.id }).from(invitations).where(vorher).limit(1))),
  );
  return jeFirma.some((gefunden) => gefunden === GESTOERT || gefunden.length > 0);
}

/**
 * Ob außer der Person noch jemand hineinkommen könnte: Einen Link für ihr Passwort, der eingelöst ist, von wem auch immer, hat ein
 * Inhaber erzeugt oder im Postausgang gesehen. Oder sie kam selbst über „Passwort vergessen?“ zurück, und Passkeys oder zweite Adresse
 * sind älter. Oder das Passwort stammt noch von der Einladung, und die kannte auch, wer eingeladen hat. Ein eigener Link (unten) setzt
 * alles zurück.
 */
async function fremdeHandMoeglich(tx: Tx, userId: string): Promise<boolean> {
  const [stand] = await tx.execute<{ moeglich: boolean; noch_das_erste: boolean }>(sql`
    with eigen as (
      select coalesce(max(redeemed_at), '-infinity') as am from password_reset_links where user_id = ${userId} and created_by = ${userId}
    ), vergessen as (
      select max(l.eingeloest_at) as am from openbuch_konto_links l, eigen where l.user_id = ${userId} and l.art = 'passwort' and l.eingeloest_at > eigen.am
    )
    select exists (select 1 from password_reset_links l, eigen where l.user_id = ${userId} and l.created_by <> ${userId} and l.redeemed_at > eigen.am)
      or exists (
        select 1 from openbuch_konto_links l, eigen
        where l.user_id = ${userId} and l.mitlesbar and l.art in ('passwort', 'email-zurueck') and l.eingeloest_at > eigen.am
      )
      or exists (select 1 from passkey p, vergessen v where p.user_id = ${userId} and coalesce(p.created_at, '-infinity') < v.am)
      or exists (select 1 from openbuch_zweitadressen z, vergessen v where z.id = ${userId} and z.bestaetigt_at < v.am) as moeglich,
      (select eigen.am = '-infinity' and vergessen.am is null from eigen, vergessen) as noch_das_erste`);
  return stand!.moeglich || (stand!.noch_das_erste && (await ausEinladung(tx, userId)));
}

/** Ob vor der nächsten Firma ein neues, eigenes Passwort nötig ist */
export const passwortVorherNoetig = (userId: string): Promise<boolean> => inZentrale(() => db.transaction((tx) => fremdeHandMoeglich(tx, userId)));

/** Vor der zweiten Firma: Token für ein neues, eigenes Passwort, wenn noch jemand anders hineinkommen könnte; sonst null */
export async function neuesPasswortVorher(userId: string): Promise<string | null> {
  return inZentrale(() =>
    withActor(userId, async (tx) => {
      await zugangSperren(tx, userId);
      if (!(await fremdeHandMoeglich(tx, userId))) return null;
      const token = EIGENER_LINK + randomBytes(32).toString("base64url");
      await alleLinksBeenden(tx, userId);
      await tx.insert(links).values({
        tokenHash: invitationHash(token),
        userId,
        createdBy: userId,
        expiresAt: sql`now() + ${`${LINK_MINUTEN} minutes`}::interval`,
      });
      return token;
    }),
  );
}

export async function verlangeEigenenZugang(tx: Tx, userId: string): Promise<void> {
  if (await fremdeHandMoeglich(tx, userId)) throw new UserError("Setz zuerst ein neues Passwort für deinen Zugang. Danach geht es hier weiter.");
}

/** Eigener Link eingelöst: Es bleibt nur das neue Passwort und der zweite Faktor, den ein Link nie umgeht */
export async function fremdesEntfernen(tx: Tx, userId: string): Promise<void> {
  await tx.delete(schema.passkey).where(eq(schema.passkey.userId, userId));
  await tx.delete(openbuchZweitadressen).where(eq(openbuchZweitadressen.id, userId));
  await verfallenLassen(tx, userId, "email-zurueck");
}
