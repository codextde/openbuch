import { randomBytes } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { invitationHash } from "./anmeldung.ts";
import { withActor } from "./db/actor.ts";
import { db, schema, type Db, type Tx } from "./db/index.ts";
import { type KontoLinkArt, openbuchKontoLinks as links } from "./db/openbuch/konto.ts";
import { setCredentialPassword } from "./passwort-link.ts";
import { verlangeNeuesPasswort } from "./passwort-pruefung.ts";
import { vertrauenBeenden } from "./vertrauter-browser.ts";

/*
 * Einmalige Links an die eigene E-Mail-Adresse: vergessenes Passwort, neue Anmeldeadresse, zweite Adresse. Was sie auslösen
 * und die E-Mails dazu stehen im Modul konto; das vergessene Passwort löst die Infrastruktur ein, neben dem Link eines
 * Inhabers (passwort-link.ts).
 */

/**
 * Neuer Link; ein offener derselben Art gilt danach nicht mehr. Nur „email-zurueck“ bleibt: Sonst nähme eine zweite Änderung
 * der ersten Adresse den Weg zurück. Das Token kommt nur in dieser Antwort vor
 */
export async function neuerKontoLink(tx: Tx, userId: string, art: KontoLinkArt, email: string, minuten: number): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  if (art !== "email-zurueck") await verfallenLassen(tx, userId, art);
  await tx.insert(links).values({ tokenHash: invitationHash(token), userId, art, email, ablaufAt: sql`now() + ${`${minuten} minutes`}::interval` });
  return token;
}

/** Offene Links einer Art gelten nicht mehr; mit `nach` nur die später angelegten */
export async function verfallenLassen(tx: Tx, userId: string, art: KontoLinkArt, nach?: Date): Promise<void> {
  const spaeter = nach && gt(links.erstelltAt, nach);
  await tx
    .update(links)
    .set({ ablaufAt: sql`now()` })
    .where(and(eq(links.userId, userId), eq(links.art, art), isNull(links.eingeloestAt), gt(links.ablaufAt, sql`now()`), spaeter));
}

/** Der Link zu `token`, solange er gilt und der Zugang sich anmelden darf */
export async function offenerKontoLink(token: string, q: Db | Tx = db) {
  if (!token) return null;
  const [row] = await q
    .select({
      id: links.id,
      art: links.art,
      userId: links.userId,
      email: links.email,
      erstelltAt: links.erstelltAt,
      expiresAt: links.ablaufAt,
      name: schema.user.name,
      anmeldeadresse: schema.user.email,
      nurPasskey: schema.user.passwordLoginDisabledAt,
    })
    .from(links)
    .innerJoin(schema.user, eq(schema.user.id, links.userId))
    .where(
      and(
        eq(links.tokenHash, invitationHash(token)),
        isNull(links.eingeloestAt),
        gt(links.ablaufAt, sql`now()`),
        isNull(schema.user.lockedAt),
        isNotNull(schema.user.role),
      ),
    );
  return row ? { ...row, nurPasskey: row.nurPasskey !== null } : null;
}

/** Löst den Link in einer Transaktion ein, in der die Zeile des Kontos gesperrt ist; null, wenn er nicht (mehr) gilt */
export async function loeseEin<T>(
  token: string,
  arten: readonly KontoLinkArt[],
  work: (tx: Tx, link: NonNullable<Awaited<ReturnType<typeof offenerKontoLink>>>) => Promise<T>,
): Promise<T | null> {
  const vorab = await offenerKontoLink(token);
  if (!vorab || !arten.includes(vorab.art)) return null;
  return withActor(vorab.userId, async (tx) => {
    await tx.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.id, vorab.userId)).for("update");
    const link = await offenerKontoLink(token, tx);
    if (!link) return null;
    await tx.update(links).set({ eingeloestAt: sql`now()` }).where(eq(links.id, link.id));
    return work(tx, link);
  });
}

/** Alle Sitzungen und vertrauten Browser enden */
export async function ueberallAbmelden(tx: Tx, userId: string): Promise<void> {
  await tx.delete(schema.session).where(eq(schema.session.userId, userId));
  await vertrauenBeenden(tx, userId);
}

/**
 * Setzt das Passwort über einen Link aus „Passwort vergessen?“. Der zweite Faktor bleibt, ebenso die Passkeys. Wer sich nur
 * mit Passkey anmeldet, kommt so nicht wieder zum Passwort: Sonst genügte das Postfach.
 */
export async function passwortMitKontoLink(token: string, password: string): Promise<boolean> {
  const vorab = await offenerKontoLink(token);
  if (vorab?.art !== "passwort" || vorab.nurPasskey) return false;
  await verlangeNeuesPasswort(password, [vorab.name, vorab.anmeldeadresse]);
  const hash = await hashPassword(password);
  return (
    (await loeseEin(token, ["passwort"], async (tx, link) => {
      if (link.nurPasskey) return false;
      await setCredentialPassword(tx, link.userId, hash);
      await ueberallAbmelden(tx, link.userId);
      await tx.insert(schema.passwordChanges).values({ userId: link.userId });
      return true;
    })) ?? false
  );
}
