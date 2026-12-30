import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { decrypt, encrypt, gespeicherterZugang } from "../../crypto.ts";
import { db, schema } from "../../db/index.ts";
import { pushAbos as p, pushSchluessel as s } from "../../db/openbuch/benachrichtigung.ts";
import { aktuelleFirma, HAUPT_NR, inZentrale, jeweilsFirma, mehrereFirmen } from "../../firmen/kontext.ts";
import type { Wo } from "../../../openbuch/benachrichtigung/geraet.ts";
import { istPunkt, neuesSchluesselpaar, type Schluesselpaar } from "./push-krypto.ts";

/*
 * Geräte, an denen eine Person Mitteilungen eingeschaltet hat (Web Push). Die Adresse des Geräts nennt sein Browser; OpenBuch
 * schickt nur an die Dienste der großen Browser, sonst ließe sich der Server mit einer erfundenen Adresse ins eigene Netz
 * schicken. Ein Gerät gehört zur Sitzung, in der es eingeschaltet wurde: Endet sie, bekommt es nichts mehr.
 */

const DIENSTE = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
/** Je Person; darüber fällt das am längsten stille Gerät weg */
const GERAETE_MAX = 10;

function bekannterDienst(adresse: string): boolean {
  const url = URL.parse(adresse);
  return url !== null && url.protocol === "https:" && url.port === "" && url.username === "" && DIENSTE.some((dienst) => dienst.test(url.hostname));
}

const istBase64Url = (wert: string) => /^[\w-]+$/.test(wert);
export const aboSchema = z.object({
  adresse: z.string().max(1000).refine(bekannterDienst, "Diesen Browser kennt OpenBuch für Mitteilungen nicht. Nimm Chrome, Edge, Firefox oder Safari."),
  p256dh: z
    .string()
    .max(200)
    .refine((wert) => istBase64Url(wert) && istPunkt(wert), "Der Schlüssel dieses Browsers ist ungültig. Lade die Seite neu und schalte noch einmal ein."),
  auth: z
    .string()
    .max(100)
    .refine((wert) => istBase64Url(wert) && Buffer.from(wert, "base64url").length === 16),
  geraet: z.string().trim().max(80),
});
export type Abo = z.infer<typeof aboSchema>;
export type Ziel = Omit<Abo, "geraet">;

const hashVon = (adresse: string) => createHash("sha256").update(adresse).digest("hex");

/** Die Sitzung eines Geräts läuft noch; im SSO-Modus zählt auch die Frist der letzten Prüfung */
export async function mitSitzung(): Promise<SQL> {
  const { session } = schema;
  const laeuft = and(gt(session.expiresAt, sql`now()`), or(isNull(session.ssoExpiresAt), gt(session.ssoExpiresAt, sql`now()`)));
  if (!mehrereFirmen())
    return sql`exists ${db
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.id, p.sessionId), laeuft))}`;
  const laufende = await inZentrale(() => db.select({ id: session.id }).from(session).where(laeuft));
  return sql`coalesce(${p.zentraleSitzung} = any(${sql.param(laufende.map(({ id }) => id))}::text[]), false)`;
}

/** Das Schlüsselpaar dieser Instanz; ein Browser kennt nur eines, deshalb teilen es sich mehrere Firmen */
export const schluesselpaar = (): Promise<Schluesselpaar> => inZentrale(eigenesPaar);

/** Beim ersten Mal erzeugt; nach einem neuen HABEN_ENCRYPTION_KEY beginnt es samt den Geräten neu */
async function eigenesPaar(): Promise<Schluesselpaar> {
  const [gespeichert] = await db.select().from(s);
  const privat = gespeichert && gespeicherterZugang(gespeichert.ciphertext);
  if (gespeichert && privat) return { oeffentlich: gespeichert.publicKey, privat };
  return db.transaction(async (tx) => {
    if (gespeichert) {
      await tx.delete(p);
      await tx.delete(s).where(eq(s.publicKey, gespeichert.publicKey));
    }
    const neu = neuesSchluesselpaar();
    await tx
      .insert(s)
      .values({ publicKey: neu.oeffentlich, ciphertext: encrypt(Buffer.from(neu.privat)) })
      .onConflictDoNothing();
    // Kam ein anderer Aufruf zuvor, gilt seines
    const [zeile] = await tx.select().from(s);
    return { oeffentlich: zeile!.publicKey, privat: decrypt(zeile!.ciphertext).toString() };
  });
}

export interface Geraet {
  id: string;
  geraet: string;
  erstelltAt: Date;
  /** Hash der Adresse: Daran erkennt der Browser, ob er dieses Gerät ist */
  hash: string;
  /** Die letzte Mitteilung kam nicht an */
  gestoert: boolean;
}

export async function ladeGeraete(userId: string): Promise<{ schluessel: string; geraete: Geraet[] }> {
  const { oeffentlich } = await schluesselpaar();
  const geraete = await db
    .select({ id: p.id, geraet: p.geraet, erstelltAt: p.erstelltAt, hash: p.adresseHash, gestoert: sql<boolean>`${p.fehler} <> ''` })
    .from(p)
    .where(and(eq(p.userId, userId), await mitSitzung()))
    .orderBy(asc(p.erstelltAt));
  return { schluessel: oeffentlich, geraete };
}

/** Ob eine Anmeldung des Browsers in dieser Firma gilt; die aus der Zeit mit nur einer in der ersten */
export const giltHier = (wo: Wo): boolean => wo === "hier" || (wo === "frueher" && aktuelleFirma().nr === HAUPT_NR);

/** Schaltet ein oder hängt ein Gerät nach dem nächsten Anmelden an die neue Sitzung. War dort jemand anderes, gehört es ab da ihm */
export async function schalteEin(userId: string, sessionId: string, eingabe: Abo): Promise<void> {
  const { geraet, ...ziel } = aboSchema.parse(eingabe);
  const sitzung = mehrereFirmen() ? { sessionId: null, zentraleSitzung: sessionId } : { sessionId, zentraleSitzung: null };
  const werte = { userId, ...sitzung, geraet, ciphertext: encrypt(Buffer.from(JSON.stringify(ziel))), fehler: "" };
  await db.transaction(async (tx) => {
    await tx
      .insert(p)
      .values({ adresseHash: hashVon(ziel.adresse), ...werte })
      .onConflictDoUpdate({
        target: p.adresseHash,
        // Was für jemand anderen noch wartete, bekommt der Neue nicht
        set: { ...werte, versuche: 0, naechsterAt: null, wartet: sql`case when ${p.userId} = ${userId} then ${p.wartet} else '{}' end` },
      });
    const zuviel = tx
      .select({ id: p.id })
      .from(p)
      .where(eq(p.userId, userId))
      .orderBy(desc(sql`greatest(${p.erstelltAt}, ${p.zuletztAt})`))
      .offset(GERAETE_MAX);
    await tx.delete(p).where(inArray(p.id, zuviel));
  });
}

export async function schalteAus(userId: string, id: string): Promise<void> {
  await db.delete(p).where(and(eq(p.userId, userId), eq(p.id, id)));
}

/** An diesem Browser hat sich jemand anderes angemeldet: Wer ihn vorher hatte, bekommt dort nichts mehr, aus keiner Firma */
export const gibFrei = (adresse: string): Promise<void> => jeweilsFirma(() => db.delete(p).where(eq(p.adresseHash, hashVon(adresse))));
