import { and, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { invitationHash } from "../../anmeldung.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { inZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { nurDieseFirma } from "../../firmen/zugang.ts";
import { allowPasswordLogin, listAccounts } from "./zugaenge.ts";
import { createPasswordLink, openPasswordLinks, PASSWORT_LINK_GUELTIG_STUNDEN, revokePasswordLink } from "./passwort-links.ts";
import { lockInvitedAccount, withManagement, ZugangError } from "./verwaltung.ts";

/*
 * Mit mehreren Firmen liegen Passwort und Passkeys in der Zentrale (server/firmen/zugang.ts). Der Inhaber einer Firma darf
 * sie nur anfassen, wenn die Person sonst nirgends einen Zugang hat; ob er das Konto verwalten darf, prüft weiter die Firma.
 */

const ANDERSWO = "Für diesen Zugang geht das nur über „Passwort vergessen?“ auf der Anmeldeseite.";

async function verlangeNurHier(userId: string): Promise<void> {
  if (!(await nurDieseFirma(userId))) throw new ZugangError(ANDERSWO);
}

/** Erst die Prüfung in der Firma, dann die Änderung in der Zentrale */
async function zentralAendern<T>(actor: string, userId: string, inhaber: string, gesperrt: string | null, work: (tx: Tx) => Promise<T>): Promise<T> {
  await withManagement(
    actor,
    async (tx) => {
      const { locked } = await lockInvitedAccount(tx, userId, inhaber);
      if (locked && gesperrt) throw new ZugangError(gesperrt);
    },
    { konto: userId },
  );
  await verlangeNurHier(userId);
  return inZentrale(() => withActor(actor, work));
}

const links = schema.passwordResetLinks;
const offen = (userId: string) => and(eq(links.userId, userId), isNull(links.redeemedAt), isNull(links.revokedAt));

const zurueckziehen = (tx: Tx, userId: string) =>
  tx
    .update(links)
    .set({ revokedAt: sql`now()` })
    .where(offen(userId))
    .returning({ id: links.id });

export async function passwortLinkErzeugen(actor: string, userId: string, now = new Date()) {
  if (!mehrereFirmen()) return createPasswordLink(actor, userId, now);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + PASSWORT_LINK_GUELTIG_STUNDEN * 3_600_000);
  await zentralAendern(
    actor,
    userId,
    "Das Passwort eines Inhabers lässt sich so nicht neu setzen.",
    "Gib den Zugang zuerst frei; ein gesperrter Zugang meldet sich nicht an.",
    async (tx) => {
      await zurueckziehen(tx, userId);
      await tx.insert(links).values({ tokenHash: invitationHash(token), userId, createdBy: actor, expiresAt });
    },
  );
  return { token, expiresAt };
}

export async function passwortLinkZurueckziehen(actor: string, userId: string): Promise<void> {
  if (!mehrereFirmen()) return revokePasswordLink(actor, userId);
  const weg = await zentralAendern(actor, userId, "Inhaber haben keinen Link für ein neues Passwort.", null, (tx) => zurueckziehen(tx, userId));
  if (weg.length === 0) throw new ZugangError("Der Link ist schon eingelöst oder zurückgezogen.");
}

export async function passwortAnmeldungErlauben(actor: string, userId: string): Promise<void> {
  if (!mehrereFirmen()) return allowPasswordLogin(actor, userId);
  await zentralAendern(actor, userId, "Den Schalter eines Inhabers setzt nur der Betreiber mit local-owner.ts zurück.", null, (tx) =>
    tx.update(schema.user).set({ passwordLoginDisabledAt: null }).where(eq(schema.user.id, userId)),
  );
}

/** Nach geänderten Rechten: Wer den alten Link für das Passwort kennt, käme sonst mit den neuen herein */
export async function passwortLinksVerfallen(actor: string, userId: string): Promise<void> {
  if (mehrereFirmen()) await inZentrale(() => withActor(actor, (tx) => zurueckziehen(tx, userId)));
}

/** Zugänge der Firma und ihre offenen Links; Schalter und Links kommen bei mehreren Firmen aus der Zentrale */
export async function zugaengeMitLinks(now = new Date()) {
  const accounts = await listAccounts();
  if (!mehrereFirmen()) return { accounts, passwordLinks: await openPasswordLinks(now) };
  const ids = accounts.map(({ id }) => id);
  const { nurPasskey, passwordLinks } = await inZentrale(async () => ({
    nurPasskey: await db
      .select({ id: schema.user.id, seit: schema.user.passwordLoginDisabledAt })
      .from(schema.user)
      .where(and(inArray(schema.user.id, ids), isNotNull(schema.user.passwordLoginDisabledAt))),
    passwordLinks: await db
      .select({ userId: links.userId, expiresAt: links.expiresAt })
      .from(links)
      .where(and(inArray(links.userId, ids), isNull(links.redeemedAt), isNull(links.revokedAt), gt(links.expiresAt, now))),
  }));
  const seit = new Map(nurPasskey.map((konto) => [konto.id, konto.seit]));
  return { accounts: accounts.map((konto) => ({ ...konto, passwordLoginDisabledAt: seit.get(konto.id) ?? null })), passwordLinks };
}
