import { and, desc, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { documentLinkEvents, documentLinks, type LinkKind } from "../../db/openbuch/kundenportal.ts";
import { today } from "../../today.ts";
import { type BelegFakten, belegFuerLink, codeAdressen, linkBis, type LinkBeleg, LINK_SPALTE, linkSpalte, widerrufBis } from "./beleg.ts";
import { loadPortalSettings, PortalError, portalOrigin } from "./einstellungen.ts";
import { type Challenge, newToken, plzNormal, tokenHash } from "./geheim.ts";
import { versucheLoeschen } from "./versuche.ts";
import { GRENZE_LINK, GRENZE_LINK_GESAMT } from "./grenzen.ts";

/*
 * Kundenlinks: Jeder Versand und jedes Kopieren legt einen eigenen an, weil Haben das Token danach nicht mehr kennt. Alle
 * Links eines Belegs gelten nebeneinander und lassen sich einzeln zurückziehen.
 */

export type DocumentLink = typeof documentLinks.$inferSelect;
export type LinkEvent = (typeof documentLinkEvents.$inferSelect)["type"];

export interface NeuerLink {
  id: string;
  url: string;
  expiresAt: Date;
}

/** Ende des Tages in Deutschland, im Winter eine Stunde früher, nie am Folgetag */
const endeDesTages = (tag: string) => new Date(`${tag}T21:59:59Z`);

export async function insertLink(tx: Tx, actor: string, beleg: LinkBeleg, wie: { origin: DocumentLink["origin"]; recipient?: string }): Promise<NeuerLink> {
  const settings = await loadPortalSettings(tx);
  if (!settings.active) throw new PortalError("Das Kundenportal ist aus. Schalte es unter Einstellungen › Kundenportal ein.");
  const fakten = await belegFuerLink(beleg, tx);
  const challenge = await frageFuer(fakten, wie.recipient ?? "", tx);
  if (!challenge) throw new PortalError("Für den Link fehlt am Kunden eine Postleitzahl oder eine E-Mail-Adresse. Eine von beiden schützt den Beleg.");
  const token = newToken(challenge);
  const [link] = await tx
    .insert(documentLinks)
    .values({
      kind: beleg.kind,
      [LINK_SPALTE[beleg.kind]]: beleg.id,
      tokenHash: tokenHash(token),
      challenge,
      origin: wie.origin,
      recipient: wie.recipient ?? "",
      expiresAt: endeDesTages(linkBis(today(), settings.validDays, fakten.noetigBis)),
      createdBy: actor,
    })
    .returning({ id: documentLinks.id, expiresAt: documentLinks.expiresAt });
  return { ...link!, url: `${portalOrigin(settings)}/k/${token}` };
}

/** So lange gilt ein gedruckter Link mindestens: Ein neuer Ausdruck ist nach dem Festschreiben nicht möglich */
const GEDRUCKT_TAGE = 365;

export interface GedruckterLink {
  url: string;
  /** Erst nach dem Setzen des Blatts und dem Ziehen der Nummer: Die Sperre des Audit-Logs kommt beim Festschreiben zuletzt */
  speichern: (tx: Tx) => Promise<void>;
}

/**
 * Link für den QR-Code auf einer Rechnung, die gerade festgeschrieben wird und deshalb noch als Entwurf in der Datenbank steht.
 * null, wenn dem Kunden fehlt, was ihn schützt; das Blatt hat dann keinen Code.
 */
export async function gedruckterLink(tx: Tx, invoiceId: string, fakten: BelegFakten): Promise<GedruckterLink | null> {
  const settings = await loadPortalSettings(tx);
  const challenge = await frageFuer(fakten, "", tx);
  if (!challenge) return null;
  const token = newToken(challenge);
  const expiresAt = endeDesTages(linkBis(today(), Math.max(settings.validDays, GEDRUCKT_TAGE), fakten.noetigBis));
  const createdBy = sql`current_setting('haben.actor')`;
  return {
    url: `${portalOrigin(settings)}/k/${token}`,
    speichern: async (q) => {
      await q.insert(documentLinks).values({ kind: "rechnung", invoiceId, tokenHash: tokenHash(token), challenge, origin: "beleg", expiresAt, createdBy });
    },
  };
}

/** Postleitzahl vom Beleg; ohne sie ein Code an die Adresse des Kunden oder die, an die der Link geht; ohne alle kein Link */
async function frageFuer(fakten: BelegFakten, empfaenger: string, tx: Tx): Promise<Challenge | null> {
  if (plzNormal(fakten.buyer?.plz ?? "").length >= 4) return "plz";
  return empfaenger || (await codeAdressen(fakten, tx)).length > 0 ? "code" : null;
}

export const createLink = (actor: string, beleg: LinkBeleg): Promise<NeuerLink> =>
  withActor(actor, (tx) => insertLink(tx, actor, beleg, { origin: "kopiert" }));

export async function linkEvent(tx: Tx, linkId: string, type: LinkEvent, detail = ""): Promise<void> {
  await tx.insert(documentLinkEvents).values({ linkId, type, detail });
}

/** Zieht einen Link zurück; ein schon zurückgezogener bleibt, wie er ist */
export async function withdrawLink(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const updated = await tx
      .update(documentLinks)
      .set({ revokedAt: sql`now()` })
      .where(and(eq(documentLinks.id, id), isNull(documentLinks.revokedAt)))
      .returning({ id: documentLinks.id });
    if (updated.length > 0) await linkEvent(tx, id, "zurueckgezogen");
  });
}

/** Zieht alle Links eines Belegs zurück, etwa mit einer zurückgenommenen Mahnung */
export async function withdrawLinksOf(tx: Tx, { kind, id }: LinkBeleg): Promise<void> {
  const links = await tx
    .update(documentLinks)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(linkSpalte(kind), id), isNull(documentLinks.revokedAt)))
    .returning({ id: documentLinks.id });
  for (const link of links) await linkEvent(tx, link.id, "zurueckgezogen");
}

/** Sperrt einen Link nach zu vielen Fehlversuchen; der Inhaber sieht es am Beleg */
export async function lockLink(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const updated = await tx
      .update(documentLinks)
      .set({ lockedAt: sql`now()` })
      .where(and(eq(documentLinks.id, id), isNull(documentLinks.lockedAt)))
      .returning({ id: documentLinks.id });
    if (updated.length > 0) await linkEvent(tx, id, "gesperrt");
  });
}

export async function unlockLink(actor: string, id: string): Promise<void> {
  const hash = await withActor(actor, async (tx) => {
    const [row] = await tx.update(documentLinks).set({ lockedAt: null }).where(eq(documentLinks.id, id)).returning({ tokenHash: documentLinks.tokenHash });
    if (!row) throw new PortalError("Den Link gibt es nicht mehr.");
    await linkEvent(tx, id, "entsperrt");
    return row.tokenHash;
  });
  await versucheLoeschen(GRENZE_LINK, hash);
  await versucheLoeschen(GRENZE_LINK_GESAMT, hash);
}

/** Verlängert einen Link, nie verkürzt er ihn */
export async function extendLink(tx: Tx, id: string, bis: string): Promise<void> {
  await tx
    .update(documentLinks)
    .set({ expiresAt: sql`greatest(${documentLinks.expiresAt}, ${endeDesTages(bis).toISOString()}::timestamptz)` })
    .where(eq(documentLinks.id, id));
}

/** Der Link zum Token, auch wenn er nicht mehr gilt; ob er gilt, sagt linkGilt */
export async function findLink(token: string, q: Db | Tx = db): Promise<DocumentLink | null> {
  const [link] = await q
    .select()
    .from(documentLinks)
    .where(eq(documentLinks.tokenHash, tokenHash(token)));
  return link ?? null;
}

const linkGilt = (link: DocumentLink, now = new Date()) => !link.revokedAt && link.expiresAt > now;

/**
 * Ob der Link gerade öffnet: Er gilt, und das Kundenportal ist an. Ist es aus, bleibt nur die Seite zu einem online geschlossenen
 * Vertrag erreichbar, solange der Verbraucher ihn widerrufen kann (§ 356a Abs. 1 BGB). Eine Sperre nach Fehlversuchen (lockedAt)
 * zählt hier nicht: Sie hält nur neues Öffnen auf, nicht den Kunden, der schon auf der Seite ist.
 */
export async function linkOffen(link: DocumentLink): Promise<boolean> {
  if (!linkGilt(link)) return false;
  if ((await loadPortalSettings()).active) return true;
  const bis = link.kind === "angebot" ? await widerrufBis(db, link.quoteId!) : null;
  return bis !== null && bis >= today();
}

/** Beleg, auf den ein Link zeigt */
export const belegOf = (link: DocumentLink): LinkBeleg => ({ kind: link.kind, id: link[LINK_SPALTE[link.kind]]! });

/** Links zu Belegen einer Art für die Seite des Belegs, neueste zuerst, mit dem letzten Öffnen; nie das Token */
export async function linksFor(kind: LinkKind, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      link: documentLinks,
      openedAt: max(sql<Date | null>`case when ${documentLinkEvents.type} = 'geoeffnet' then ${documentLinkEvents.createdAt} end`),
    })
    .from(documentLinks)
    .leftJoin(documentLinkEvents, eq(documentLinkEvents.linkId, documentLinks.id))
    .where(inArray(linkSpalte(kind), ids))
    .groupBy(documentLinks.id)
    .orderBy(desc(documentLinks.createdAt));
  return rows.map(({ link, openedAt }) => ({
    id: link.id,
    documentId: belegOf(link).id,
    challenge: link.challenge,
    origin: link.origin,
    recipient: link.recipient,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    revokedAt: link.revokedAt,
    lockedAt: link.lockedAt,
    openedAt: openedAt ? new Date(openedAt) : null,
  }));
}

/** Verlauf aller Links eines Belegs, neueste zuerst */
export async function linkEventsFor(kind: LinkKind, id: string, limit = 50) {
  return db
    .select({
      id: documentLinkEvents.id,
      linkId: documentLinkEvents.linkId,
      type: documentLinkEvents.type,
      detail: documentLinkEvents.detail,
      createdAt: documentLinkEvents.createdAt,
    })
    .from(documentLinkEvents)
    .innerJoin(documentLinks, eq(documentLinks.id, documentLinkEvents.linkId))
    .where(eq(linkSpalte(kind), id))
    .orderBy(desc(documentLinkEvents.createdAt))
    .limit(limit);
}
