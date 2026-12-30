import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { inRuhezeit } from "../../../openbuch/benachrichtigung/arten.ts";
import { decrypt, encrypt, gespeicherterZugang } from "../../crypto.ts";
import { db } from "../../db/index.ts";
import { benachrichtigungen as b, pushAbos as p, pushSchluessel as s } from "../../db/openbuch/benachrichtigung.ts";
import { UserError } from "../../errors.ts";
import { baseUrl, errorCause, logFailure } from "../mail/index.ts";
import { berlinDateHour } from "@haben/core";
import { personen } from "./personen.ts";
import { ausweis, neuesSchluesselpaar, type Schluesselpaar, verschluessele } from "./push-krypto.ts";
import { ladeWahl } from "./wahl.ts";

/*
 * Mitteilungen auf Geräten, an denen eine Person sie eingeschaltet hat (Web Push). Die Adresse des Geräts nennt sein Browser;
 * OpenBuch schickt nur an die Dienste der großen Browser, sonst ließe sich der Server mit einer erfundenen Adresse ins eigene
 * Netz schicken. Der Dienst sieht Zeitpunkt und Adresse dieser Instanz, den Inhalt nicht.
 */

const DIENSTE = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
/** Je Person; darüber fällt das am längsten stille Gerät weg */
const GERAETE_MAX = 10;
/** Darüber kommt eine Mitteilung für alles statt vieler */
const EINZELN_BIS = 3;
/** Was länger liegen blieb, etwa weil der Server aus war, ist keine Mitteilung mehr wert */
const HOECHSTENS = sql`interval '1 day'`;
const ZEITLIMIT_MS = 10_000;

function bekannterDienst(adresse: string): boolean {
  const url = URL.parse(adresse);
  return url !== null && url.protocol === "https:" && url.port === "" && url.username === "" && DIENSTE.some((dienst) => dienst.test(url.hostname));
}

const laenge = (bytes: number) => (wert: string) => /^[\w-]+$/.test(wert) && Buffer.from(wert, "base64url").length === bytes;
export const aboSchema = z.object({
  adresse: z.string().max(1000).refine(bekannterDienst, "Diesen Browser kennt OpenBuch für Mitteilungen nicht. Nimm Chrome, Edge, Firefox oder Safari."),
  p256dh: z.string().max(200).refine(laenge(65)),
  auth: z.string().max(100).refine(laenge(16)),
  geraet: z.string().trim().max(80),
});
export type Abo = z.infer<typeof aboSchema>;
type Ziel = Omit<Abo, "geraet">;

const hashVon = (adresse: string) => createHash("sha256").update(adresse).digest("hex");

/** Das Schlüsselpaar dieser Instanz, beim ersten Mal erzeugt; nach einem neuen HABEN_ENCRYPTION_KEY beginnt es samt den Geräten neu */
async function schluesselpaar(): Promise<Schluesselpaar> {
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
}

export async function ladeGeraete(userId: string): Promise<{ schluessel: string; geraete: Geraet[] }> {
  const { oeffentlich } = await schluesselpaar();
  const geraete = await db
    .select({ id: p.id, geraet: p.geraet, erstelltAt: p.erstelltAt, hash: p.adresseHash })
    .from(p)
    .where(eq(p.userId, userId))
    .orderBy(asc(p.erstelltAt));
  return { schluessel: oeffentlich, geraete };
}

/** Meldet sich an einem Gerät jemand anderes an und schaltet ein, gehört es ab da ihm */
export async function schalteEin(userId: string, eingabe: Abo): Promise<void> {
  const { geraet, ...ziel } = aboSchema.parse(eingabe);
  const werte = { userId, geraet, ciphertext: encrypt(Buffer.from(JSON.stringify(ziel))), fehler: "", zuletztAt: null };
  await db.transaction(async (tx) => {
    await tx
      .insert(p)
      .values({ adresseHash: hashVon(ziel.adresse), ...werte })
      .onConflictDoUpdate({ target: p.adresseHash, set: werte });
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

export interface Mitteilung {
  titel: string;
  text: string;
  pfad: string;
}

/** Schickt eine Anfrage an den Dienst des Browsers; ersetzbar im Test */
export type Senden = (adresse: string, init: RequestInit) => Promise<{ status: number }>;

type Ergebnis = "ok" | "weg" | "spaeter";

async function anGeraet(abo: typeof p.$inferSelect, paar: Schluesselpaar, mitteilung: Mitteilung, senden: Senden): Promise<Ergebnis> {
  const zugang = gespeicherterZugang(abo.ciphertext);
  if (!zugang) return "weg";
  const { adresse, p256dh, auth } = JSON.parse(zugang) as Ziel;
  const antwort = await senden(adresse, {
    method: "POST",
    headers: {
      Authorization: ausweis(adresse, paar, baseUrl().replace(/^http:/, "https:")),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(12 * 3600),
      Urgency: "normal",
    },
    body: new Uint8Array(verschluessele(JSON.stringify(mitteilung), { p256dh, auth })),
    redirect: "manual",
    signal: AbortSignal.timeout(ZEITLIMIT_MS),
  }).catch((cause: unknown) => {
    logFailure("Mitteilung an ein Gerät", errorCause(cause));
    return { status: 0 };
  });
  if (antwort.status >= 200 && antwort.status < 300) return "ok";
  // Abgemeldet, App entfernt oder Erlaubnis entzogen
  if (antwort.status === 404 || antwort.status === 410) return "weg";
  if (antwort.status !== 0) logFailure("Mitteilung an ein Gerät", `Der Dienst antwortet mit ${antwort.status}`);
  return "spaeter";
}

/** An alle Geräte einer Person; `erreicht` zählt die, die der Dienst angenommen hat */
async function anPerson(userId: string, mitteilungen: readonly Mitteilung[], senden: Senden): Promise<{ geraete: number; erreicht: number }> {
  const abos = await db.select().from(p).where(eq(p.userId, userId));
  if (abos.length === 0) return { geraete: 0, erreicht: 0 };
  const paar = await schluesselpaar();
  const ergebnisse = await Promise.all(
    abos.map(async (abo) => {
      for (const mitteilung of mitteilungen) {
        const ergebnis = await anGeraet(abo, paar, mitteilung, senden);
        if (ergebnis === "weg") await db.delete(p).where(eq(p.id, abo.id));
        if (ergebnis !== "ok") return false;
      }
      await db.update(p).set({ zuletztAt: sql`now()` }).where(eq(p.id, abo.id));
      return true;
    }),
  );
  return { geraete: abos.length, erreicht: ergebnisse.filter(Boolean).length };
}

const zusammen = (zeilen: readonly Mitteilung[]): Mitteilung[] =>
  zeilen.length <= EINZELN_BIS
    ? [...zeilen]
    : [
        {
          titel: `${zeilen.length} Neuigkeiten`,
          text: zeilen
            .slice(0, EINZELN_BIS)
            .map(({ titel }) => titel)
            .join("\n"),
          pfad: "/benachrichtigungen",
        },
      ];

/** Jede Minute: hinaus, was vorgemerkt ist; in der Ruhezeit einer Person wartet es bis zu ihrem Ende */
export async function versendePush(jetzt = new Date(), senden: Senden = fetch): Promise<number> {
  await db
    .update(b)
    .set({ pushOffen: false })
    .where(and(b.pushOffen, lt(b.erstelltAt, sql`now() - ${HOECHSTENS}`)));
  const offen = await db.selectDistinct({ id: b.userId }).from(b).where(and(b.pushOffen));
  if (offen.length === 0) return 0;
  const erlaubt = new Map((await personen()).map((person) => [person.id, person]));
  const { hour } = berlinDateHour(jetzt);
  // let: Zahl der Geräte, die etwas bekommen haben
  let erreicht = 0;
  for (const { id } of offen) {
    const { ruheVon, ruheBis } = await ladeWahl(id);
    if (inRuhezeit(hour, ruheVon, ruheBis)) continue;
    // Erst abhaken, dann senden: Ein zweiter Lauf findet sie nicht mehr
    const zeilen = await db
      .update(b)
      .set({ pushOffen: false })
      .where(and(eq(b.userId, id), b.pushOffen))
      .returning({ titel: b.titel, text: b.text, pfad: b.pfad, erstelltAt: b.erstelltAt });
    const mitteilungen = zeilen
      .filter(({ pfad }) => erlaubt.get(id)?.oeffnet(pfad))
      .toSorted((x, y) => x.erstelltAt.getTime() - y.erstelltAt.getTime())
      .map(({ erstelltAt: _, ...mitteilung }) => mitteilung);
    if (mitteilungen.length === 0) continue;
    erreicht += (await anPerson(id, zusammen(mitteilungen), senden)).erreicht;
  }
  return erreicht;
}

/** Zum Ausprobieren, gleich und auch in der Ruhezeit */
export async function sendeProbe(userId: string, senden: Senden = fetch): Promise<void> {
  const probe = { titel: "OpenBuch", text: "So kommen deine Mitteilungen an.", pfad: "/benachrichtigungen" };
  const { geraete, erreicht } = await anPerson(userId, [probe], senden);
  if (geraete === 0) throw new UserError("Auf keinem Gerät sind Mitteilungen eingeschaltet.");
  if (erreicht === 0) throw new UserError("Kein Gerät war erreichbar. Schalte die Mitteilungen dort aus und wieder ein.");
}
