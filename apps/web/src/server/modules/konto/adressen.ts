import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { openbuchKontoLinks as links, openbuchZweitadressen as zweitadressen } from "../../db/openbuch/konto.ts";
import { UserError } from "../../errors.ts";
import { alleLinksVerfallenLassen, verfallenLassen } from "../../konto-link-verfall.ts";
import { loeseEin, neuerKontoLink, offenerKontoLink, ueberallAbmelden } from "../../konto-link.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { LINK_MINUTEN, postBereit, schicke, schickeNebenbei, seite } from "./post.ts";

/*
 * Anmeldeadresse ändern und zweite Adresse hinterlegen. Beides gilt erst, wenn jemand den Link in der neuen Adresse öffnet
 * und bestätigt. Die bisherige Adresse bekommt sieben Tage lang einen Weg zurück.
 */

export const adresseSchema = z.string().trim().toLowerCase().max(200).pipe(z.email("Das ist keine E-Mail-Adresse."));

type Person = { id: string; email: string };

async function vorbereiten(): Promise<void> {
  if (ssoOnly()) throw new UserError("Im SSO-Modus verwaltet der Anmeldedienst die E-Mail-Adresse.");
  if (!(await postBereit())) throw new UserError("Dafür braucht OpenBuch einen E-Mail-Versand. Richte ihn unter Einstellungen › E-Mail ein.");
}

/** Offene Bestätigungen und die zweite Adresse, für die Karte „Anmeldeadresse“ */
export async function meineAdressen(userId: string) {
  const offen = await db
    .select({ art: links.art, email: links.email, bis: links.ablaufAt })
    .from(links)
    .where(and(eq(links.userId, userId), sql`${links.art} in ('email', 'zweitadresse')`, sql`${links.eingeloestAt} is null`, sql`${links.ablaufAt} > now()`));
  const [zweite] = await db.select({ email: zweitadressen.email }).from(zweitadressen).where(eq(zweitadressen.id, userId));
  const zu = (art: "email" | "zweitadresse") => offen.find((link) => link.art === art) ?? null;
  return { zweite: zweite?.email ?? null, offeneAdresse: zu("email"), offeneZweite: zu("zweitadresse"), post: await postBereit() };
}

const vergeben = async (tx: Tx, email: string, userId: string): Promise<boolean> =>
  (
    await tx
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(and(eq(sql`lower(${schema.user.email})`, email), ne(schema.user.id, userId)))
  ).length > 0;

async function erwarteVersand(an: string, betreff: string, absaetze: readonly string[]): Promise<void> {
  const { ok, error } = await schicke(an, betreff, absaetze);
  if (!ok) throw new UserError(error ?? "Die E-Mail konnte nicht gesendet werden.");
}

export async function beantrageAdresse(person: Person, email: string): Promise<void> {
  await vorbereiten();
  if (email === person.email.toLowerCase()) throw new UserError("Mit dieser Adresse meldest du dich schon an.");
  const { neu, zurueck } = await withActor(person.id, async (tx) => {
    if (await vergeben(tx, email, person.id)) throw new UserError("Diese Adresse gehört schon zu einem anderen Zugang.");
    return {
      neu: await neuerKontoLink(tx, person.id, "email", email, LINK_MINUTEN.email),
      zurueck: await neuerKontoLink(tx, person.id, "email-zurueck", person.email, LINK_MINUTEN["email-zurueck"]),
    };
  });
  await erwarteVersand(email, "OpenBuch: Neue Anmeldeadresse bestätigen", [
    "Hallo,",
    "mit dieser Adresse möchtest du dich künftig bei OpenBuch anmelden. Bestätige sie innerhalb einer Stunde:",
    seite(`/konto-link/${neu}`),
    "Bis dahin gilt deine bisherige Adresse. Warst du das nicht, musst du nichts tun.",
  ]);
  schickeNebenbei(() =>
    schicke(person.email, "OpenBuch: Deine Anmeldeadresse soll sich ändern", [
      "Hallo,",
      `für deinen Zugang zu OpenBuch wurde eine neue Anmeldeadresse eingetragen: ${email}. Sie gilt, sobald sie dort bestätigt ist.`,
      "Warst du das nicht? Dann nimm die Änderung hier zurück, innerhalb von sieben Tagen und auch nach der Bestätigung. Alle Sitzungen enden dabei:",
      seite(`/konto-link/${zurueck}`),
    ]),
  );
}

export async function beantrageZweitadresse(person: Person, email: string): Promise<void> {
  await vorbereiten();
  if (email === person.email.toLowerCase()) throw new UserError("Nimm eine andere Adresse als die, mit der du dich anmeldest.");
  const token = await withActor(person.id, (tx) => neuerKontoLink(tx, person.id, "zweitadresse", email, LINK_MINUTEN.zweitadresse));
  await erwarteVersand(email, "OpenBuch: Zweite Adresse bestätigen", [
    "Hallo,",
    `diese Adresse soll Sicherheitshinweise und Links für ein neues Passwort zum Zugang ${person.email} bekommen. Bestätige sie innerhalb eines Tages:`,
    seite(`/konto-link/${token}`),
    "Sagt dir das nichts, musst du nichts tun.",
  ]);
  schickeNebenbei(() =>
    schicke(person.email, "OpenBuch: Zweite Adresse eingetragen", [
      "Hallo,",
      `für deinen Zugang zu OpenBuch wurde eine zweite Adresse eingetragen: ${email}. Sobald sie dort bestätigt ist, bekommt sie Sicherheitshinweise und den Link für ein neues Passwort.`,
      "Warst du das nicht? Dann ändere gleich dein Passwort. Der Antrag gilt danach nicht mehr, und alle Sitzungen enden:",
      seite("/zugang"),
    ]),
  );
}

export async function entferneZweitadresse(userId: string): Promise<void> {
  await withActor(userId, async (tx) => {
    await verfallenLassen(tx, userId, "zweitadresse");
    await tx.delete(zweitadressen).where(eq(zweitadressen.id, userId));
  });
}

export async function verwirfAdresse(userId: string): Promise<void> {
  await withActor(userId, (tx) => verfallenLassen(tx, userId, "email"));
}

/** Für die Seite des Links: worum es geht, ohne etwas zu ändern. E-Mail-Programme öffnen Links vorab */
export async function kontoLinkAnsicht(token: string) {
  const link = await offenerKontoLink(token);
  if (!link || link.art === "passwort") return null;
  return { art: link.art, email: link.email, geaendert: link.art === "email-zurueck" && link.anmeldeadresse !== link.email };
}

/** Bestätigt eine Adresse oder nimmt die Änderung zurück; null, wenn der Link nicht (mehr) gilt */
export async function loeseKontoLinkEin(token: string): Promise<{ art: "email" | "zweitadresse" | "email-zurueck"; passwortLink?: string } | null> {
  return loeseEin(token, ["email", "zweitadresse", "email-zurueck"], async (tx, link) => {
    if (link.art === "zweitadresse") {
      await tx
        .insert(zweitadressen)
        .values({ id: link.userId, email: link.email })
        .onConflictDoUpdate({ target: zweitadressen.id, set: { email: link.email, bestaetigtAt: sql`now()` } });
      return { art: link.art };
    }
    if (link.art === "email") {
      if (await vergeben(tx, link.email, link.userId)) throw new UserError("Diese Adresse gehört inzwischen zu einem anderen Zugang.");
      await tx.update(schema.user).set({ email: link.email, emailVerified: true, updatedAt: new Date() }).where(eq(schema.user.id, link.userId));
      await verfallenLassen(tx, link.userId, "passwort");
      await ueberallAbmelden(tx, link.userId);
      return { art: link.art };
    }
    if (link.anmeldeadresse !== link.email) {
      if (await vergeben(tx, link.email, link.userId)) throw new UserError("Deine bisherige Adresse gehört inzwischen zu einem anderen Zugang.");
      await tx.update(schema.user).set({ email: link.email, updatedAt: new Date() }).where(eq(schema.user.id, link.userId));
    }
    await alleLinksVerfallenLassen(tx, link.userId);
    await verfallenLassen(tx, link.userId, "email-zurueck", link.erstelltAt);
    // Eine zweite Adresse aus der Zeit nach dem Antrag kann von derselben fremden Hand stammen
    await tx
      .delete(zweitadressen)
      .where(and(eq(zweitadressen.id, link.userId), sql`${zweitadressen.bestaetigtAt} >= ${link.erstelltAt.toISOString()}::timestamptz`));
    await ueberallAbmelden(tx, link.userId);
    // Jemand war angemeldet, also gleich ein neues Passwort; wer nur Passkeys nutzt, prüft stattdessen diese
    const passwortLink = link.nurPasskey ? undefined : await neuerKontoLink(tx, link.userId, "passwort", link.email, LINK_MINUTEN.passwort);
    return { art: "email-zurueck" as const, passwortLink };
  });
}
