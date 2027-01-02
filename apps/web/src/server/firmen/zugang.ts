import { and, eq, inArray, lt, ne, notInArray, sql } from "drizzle-orm";
import { accountState, claimInvitation, linkInvitation, openInvitation, recordLogin } from "../anmeldung.ts";
import { withActor } from "../db/actor.ts";
import { db, schema, type Db, type Tx } from "../db/index.ts";
import { openbuchFirmenSitzungen, openbuchFirmenZugaenge as zugaenge } from "../db/openbuch/firmen.ts";
import { UserError } from "../errors.ts";
import type { Rolle } from "../../lib/rollen.ts";
import { APP_ANMELDUNG } from "../../openbuch/app/vertrag.ts";
import { uebernehmeEinladungsrechte } from "../rechte/schreiben.ts";
import { vertrauenBeenden } from "../vertrauter-browser.ts";
import { alleLinksBeenden, verlangeEigenenZugang, zugangSperren } from "./eigener-zugang.ts";
import { GESTOERT, wennErreichbar } from "./erreichbar.ts";
import { alleFirmen, aktuelleFirma, type Firma, HAUPTFIRMA, inFirma, inZentrale, istZentrale, jeFirma, mehrereFirmen } from "./kontext.ts";

/*
 * Ein Zugang, mehrere Firmen: Konto, Passwort, Passkeys und Sitzungen stehen in der Zentrale. Ob jemand in eine Firma darf
 * und was er dort darf, steht allein in deren Tabelle „user“ (gleiche ID) und den Rechten daneben; jede Anfrage liest es dort.
 * openbuch_firmen_zugaenge in der Zentrale ist nur das Inhaltsverzeichnis dazu, für Umschalter und Startseite.
 */

const AKTEUR = "system:firmen";

export interface Person {
  id: string;
  name: string;
  email: string;
}

interface Sitzung {
  id: string;
  loginMethod?: unknown;
  userAgent?: string | null;
  ipAddress?: string | null;
}

/** Sitzungen, die diese Firma schon gezählt hat, damit nicht jede Anfrage schreibt */
const gezaehlt = jeFirma(() => new Set<string>());
const GEZAEHLT_HOECHSTENS = 1000;

/** Der erste Aufruf der Firma in einer Sitzung ist dort die Anmeldung: für die Liste der Zugänge und „seit dem letzten Besuch“ */
async function alsAnmeldungZaehlen(sitzung: Sitzung, userId: string, role: Rolle): Promise<void> {
  // Die OpenBuch-App holt sich bei jedem Öffnen eine Sitzung; angemeldet hat sich die Person beim Verbinden
  if (sitzung.loginMethod === APP_ANMELDUNG || gezaehlt.has(sitzung.id)) return;
  const neu = await db.insert(openbuchFirmenSitzungen).values({ sitzung: sitzung.id, userId }).onConflictDoNothing().returning();
  if (neu.length > 0) await recordLogin(userId, role, typeof sitzung.loginMethod === "string" ? sitzung.loginMethod : "firmenwechsel", undefined, sitzung);
  if (gezaehlt.size >= GEZAEHLT_HOECHSTENS) gezaehlt.clear();
  gezaehlt.add(sitzung.id);
}

/** Eine Sitzung hält höchstens so lange, wie jemand sie nutzt; nach einem Jahr ist die Zeile sicher übrig */
export async function alteSitzungenVergessen(): Promise<void> {
  if (mehrereFirmen()) await db.delete(openbuchFirmenSitzungen).where(lt(openbuchFirmenSitzungen.at, sql`now() - interval '400 days'`));
}

/**
 * Das Konto der Sitzung mit Rolle und Sperre der gewählten Firma; null, wenn die Person dort keinen Zugang hat. Mit nur einer
 * Firma stehen beide schon am Konto.
 */
export async function kontoInFirma<K extends Person, S extends Sitzung>({ user, session }: { user: K; session: S }): Promise<K | null> {
  if (!mehrereFirmen()) return user;
  const { role, lockedAt, name, email } = schema.user;
  const [zeile] = await db.select({ role, lockedAt, name, email }).from(schema.user).where(eq(schema.user.id, user.id));
  // Die Rolle in der Zentrale gilt nirgends. Gefragt wird trotzdem, sonst verriete die Dauer der Antwort, welche Firmen es gibt
  if (istZentrale() || !zeile?.role) return null;
  if (zeile.name !== user.name || zeile.email !== user.email) await personenAngleichen();
  if (!zeile.lockedAt) await alsAnmeldungZaehlen(session, user.id, zeile.role);
  return { ...user, role: zeile.role, lockedAt: zeile.lockedAt };
}

/** Name und E-Mail ändern sich in der Zentrale; in der gewählten Firma stehen sie für Listen, Vermerke und E-Mails */
export async function personenAngleichen(): Promise<void> {
  const hier = await db.select({ id: schema.user.id, name: schema.user.name, email: schema.user.email }).from(schema.user);
  const zentral = await inZentrale(() =>
    db
      .select({ id: schema.user.id, name: schema.user.name, email: schema.user.email })
      .from(schema.user)
      .where(
        inArray(
          schema.user.id,
          hier.map(({ id }) => id),
        ),
      ),
  );
  const alt = new Map(hier.map((person) => [person.id, person]));
  const neu = zentral.filter(({ id, name, email }) => alt.get(id)!.name !== name || alt.get(id)!.email !== email);
  if (neu.length === 0) return;
  await withActor(AKTEUR, async (tx) => {
    // Zwei Personen können ihre Adressen getauscht haben, und jede gibt es nur einmal
    for (const { id } of neu)
      await tx
        .update(schema.user)
        .set({ email: sql`'wechsel:' || ${schema.user.id}` })
        .where(eq(schema.user.id, id));
    for (const { id, name, email } of neu) await tx.update(schema.user).set({ name, email, updatedAt: new Date() }).where(eq(schema.user.id, id));
  });
}

/** Gleich nach einer Änderung in allen Firmen der Person; eine, die gerade nicht antwortet, holt es beim nächsten Besuch nach */
export async function ueberallAngleichen(userId: string): Promise<void> {
  for (const firma of await firmenVon(userId)) await wennErreichbar(firma, personenAngleichen);
}

/** Firmen, in denen die Person einen Zugang hat, auch einen gesperrten; ohne archivierte */
export async function firmenVon(userId: string): Promise<Firma[]> {
  if (!mehrereFirmen()) return [];
  const zeilen = await inZentrale(() => db.select({ firma: zugaenge.firma }).from(zugaenge).where(eq(zugaenge.userId, userId)));
  return alleFirmen().filter(({ nr }) => zeilen.some(({ firma }) => firma === nr));
}

export interface FirmaDerPerson extends Firma {
  role: Rolle;
}

type FirmaInListe = Firma & { role: Rolle | null };

/**
 * Die Firmen der Person für Umschalter und Startseite. Welche das sind, steht in der Zentrale; jede sagt selbst, ob die Person noch
 * hinein darf. Antwortet eine nicht, bleibt sie in der Liste, ohne Rolle.
 */
export async function firmenListe(userId: string): Promise<FirmaInListe[]> {
  const staende = await Promise.all(
    (await firmenVon(userId)).map(async (firma) => ({ firma, stand: await wennErreichbar(firma, () => accountState(userId)) })),
  );
  return staende.flatMap<FirmaInListe>(({ firma, stand }) => {
    if (stand === GESTOERT) return [{ ...firma, role: null }];
    return stand?.role && !stand.locked ? [{ ...firma, role: stand.role }] : [];
  });
}

/** Firmen, die die Person gerade öffnen kann, mit ihrer Rolle dort */
export const offeneFirmen = async (userId: string): Promise<FirmaDerPerson[]> =>
  (await firmenListe(userId)).flatMap(({ role, ...firma }) => (role ? [{ ...firma, role }] : []));

/** Neue Firmen legt an, wer Inhaber der ersten ist: Sie trägt die Installation */
export async function darfFirmenVerwalten(userId: string): Promise<boolean> {
  const stand = await inFirma(HAUPTFIRMA, () => accountState(userId));
  return stand?.role === "inhaber" && !stand.locked;
}

/** Für Einstellungen, die in der Zentrale stehen und so für alle Firmen gelten */
export async function verlangeInstallation(userId: string): Promise<void> {
  if (mehrereFirmen() && !(await darfFirmenVerwalten(userId))) throw new UserError("Das gilt für alle Firmen. Ändern kann es nur ein Inhaber der ersten.");
}

/** Ob das Konto nur zur Firma `nr` gehört, in der Zentrale nachgesehen. Sonst ginge ein neues Passwort durch deren Inhaber auch die anderen etwas an */
export async function nurInFirma(userId: string, nr: number, q: Db | Tx = db): Promise<boolean> {
  const andere = await q
    .select({ firma: zugaenge.firma })
    .from(zugaenge)
    .where(and(eq(zugaenge.userId, userId), ne(zugaenge.firma, nr)));
  return andere.length === 0;
}

export async function nurDieseFirma(userId: string): Promise<boolean> {
  const { nr } = aktuelleFirma();
  return inZentrale(() => nurInFirma(userId, nr));
}

/** Die Firma der Person, wenn sie zu keiner anderen gehört, auch zu keiner archivierten */
export async function einzigeFirma(userId: string): Promise<Firma | null> {
  const [erste, ...weitere] = await inZentrale(() => db.select({ firma: zugaenge.firma }).from(zugaenge).where(eq(zugaenge.userId, userId)));
  return weitere.length === 0 ? (alleFirmen().find(({ nr }) => nr === erste?.firma) ?? null) : null;
}

/**
 * Trägt die Person mit der ID aus der Zentrale in die gewählte Firma ein; die Rolle kommt aus einer Einladung oder von „Neue Firma“.
 * Erst die Zentrale: Ab der zweiten Firma gilt dort kein Link eines Inhabers mehr, bevor die Person in der neuen etwas darf.
 */
export async function personEintragen(actor: string, person: Person, role: Rolle, vorher?: (tx: Tx, userId: string) => Promise<void>): Promise<void> {
  const { nr } = aktuelleFirma();
  await inZentrale(() =>
    withActor(actor, async (tx) => {
      await zugangSperren(tx, person.id);
      if (!(await nurInFirma(person.id, nr, tx))) {
        await vorher?.(tx, person.id);
        await alleLinksBeenden(tx, person.id);
      }
      await tx.insert(zugaenge).values({ userId: person.id, firma: nr }).onConflictDoNothing();
    }),
  );
  await withActor(actor, (tx) => tx.insert(schema.user).values({ id: person.id, name: person.name, email: person.email, role }).onConflictDoNothing());
}

/** Firma, in der die Einladung offen ist; null, wenn der Link nirgends (mehr) gilt */
export async function firmaDerEinladung(token: string): Promise<Firma | null> {
  const suche = await Promise.all(alleFirmen().map(async (firma) => ({ firma, einladung: await wennErreichbar(firma, () => openInvitation(token)) })));
  const treffer = suche.find(({ einladung }) => einladung && einladung !== GESTOERT);
  if (!treffer && suche.some(({ einladung }) => einladung === GESTOERT))
    throw new UserError("Eine Datenbank antwortet gerade nicht. Versuch es in ein paar Minuten noch einmal.");
  return treffer?.firma ?? null;
}

/** Löst die Einladung für ein bestehendes oder gerade angelegtes Konto ein; false, wenn sie nicht (mehr) gilt */
export async function einladungEinloesen(token: string, person: Person): Promise<Firma | null> {
  const firma = await firmaDerEinladung(token);
  if (!firma) return null;
  // Vor dem Einlösen, damit die Einladung danach noch gilt; personEintragen sieht unter der Sperre noch einmal nach
  if ((await firmenVon(person.id)).length > 0) await inZentrale(() => withActor(person.id, (tx) => verlangeEigenenZugang(tx, person.id)));
  return inFirma(firma, async () => {
    if ((await accountState(person.id))?.role) throw new UserError(`Du hast in „${firma.name}“ schon einen Zugang.`);
    const eingeloest = await claimInvitation(token, person.email);
    if (!eingeloest) return null;
    await personEintragen("system:einladung", person, eingeloest.role, verlangeEigenenZugang);
    await linkInvitation(token, person.id);
    await uebernehmeEinladungsrechte(token, person.id);
    return firma;
  });
}

/**
 * Zieht die Zentrale nach, wenn eine Firma jemanden sperrt oder entfernt: Wer nirgends mehr hinein darf, verliert seine
 * Sitzungen, wer in keiner Firma mehr steht, sein Konto. Geht vom Stand der Firmen aus, ein zweiter Lauf ändert nichts.
 */
export async function zugangAbgleichen(actor: string, userId: string): Promise<void> {
  if (!mehrereFirmen()) return;
  const alle = await Promise.all(alleFirmen().map(async (firma) => ({ nr: firma.nr, stand: await wennErreichbar(firma, () => accountState(userId)) })));
  const staende = alle.flatMap(({ nr, stand }) => (stand === GESTOERT ? [] : [{ nr, stand }]));
  const mit = staende.filter(({ stand }) => stand?.role);
  const ohne = staende.filter(({ stand }) => !stand?.role).map(({ nr }) => nr);
  await inZentrale(() =>
    withActor(actor, async (tx) => {
      // Erst die Person, dann ihre Sitzungen und Geräte, wie überall sonst (app-sitzung.ts)
      await zugangSperren(tx, userId);
      if (mit.length > 0)
        await tx
          .insert(zugaenge)
          .values(mit.map(({ nr }) => ({ userId, firma: nr })))
          .onConflictDoNothing();
      if (ohne.length > 0) await tx.delete(zugaenge).where(and(eq(zugaenge.userId, userId), inArray(zugaenge.firma, ohne)));
      // Was in einer Firma ohne Antwort gilt, weiß gerade niemand; dort prüft jede Anfrage selbst
      if (staende.length < alle.length || mit.some(({ stand }) => !stand!.locked)) return;
      await tx.delete(schema.session).where(eq(schema.session.userId, userId));
      await vertrauenBeenden(tx, userId);
      const [rest] = await tx.select({ firma: zugaenge.firma }).from(zugaenge).where(eq(zugaenge.userId, userId)).limit(1);
      if (!rest) await kontoEntfernen(tx, userId);
    }),
  );
}

/** Den letzten Inhaber der Zentrale hält ein Trigger; von ihm bleibt nur der Eintrag, ohne Anmeldung */
async function kontoEntfernen(tx: Tx, userId: string): Promise<void> {
  const [anderer] = await tx
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(and(eq(schema.user.role, "inhaber"), notInArray(schema.user.id, [userId])))
    .limit(1);
  const [konto] = await tx.select({ role: schema.user.role }).from(schema.user).where(eq(schema.user.id, userId));
  if (konto?.role !== "inhaber" || anderer) return void (await tx.delete(schema.user).where(eq(schema.user.id, userId)));
  await tx.update(schema.user).set({ passwordLoginDisabledAt: null }).where(eq(schema.user.id, userId));
  await tx.delete(schema.account).where(eq(schema.account.userId, userId));
  await tx.delete(schema.passkey).where(eq(schema.passkey.userId, userId));
}
