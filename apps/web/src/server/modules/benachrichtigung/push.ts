import { berlinDateHour } from "@haben/core";
import { and, asc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { inRuhezeit } from "../../../openbuch/benachrichtigung/arten.ts";
import { gespeicherterZugang } from "../../crypto.ts";
import { db } from "../../db/index.ts";
import { benachrichtigungen as b, pushAbos as p } from "../../db/openbuch/benachrichtigung.ts";
import { UserError } from "../../errors.ts";
import { firmenPfad, mitFirmenname } from "../../firmen/kontext.ts";
import { baseUrl, errorCause, logFailure } from "../mail/index.ts";
import { type Person, personen } from "./personen.ts";
import { mitSitzung, schluesselpaar, type Ziel } from "./push-geraete.ts";
import { ausweis, istPunkt, type Schluesselpaar, verschluessele } from "./push-krypto.ts";
import { nurSichtbare } from "./sicht.ts";
import { ladeWahl } from "./wahl.ts";

/*
 * Versand der Mitteilungen auf Geräte. Neues steht zuerst bei jedem Gerät als wartend (openbuch_push_abos.wartet) und verschwindet
 * dort erst, wenn der Dienst des Browsers es angenommen hat. Eine Störung oder ein Neustart verliert so nichts; im schlimmsten Fall
 * kommt eine Mitteilung doppelt. Der Dienst sieht Zeitpunkt und Adresse dieser Instanz, den Inhalt nicht.
 */

/** Darüber kommt eine Mitteilung für alles statt vieler */
const EINZELN_BIS = 3;
/** Was länger liegen blieb, etwa weil der Server aus war, ist keine Mitteilung mehr wert */
const HOECHSTENS = sql`interval '1 day'`;
const ZEITLIMIT_MS = 10_000;
const MINUTE_MS = 60_000;
/** So lange gehört ein Gerät einem Lauf; stirbt er, übernimmt danach der nächste */
const UEBERNAHME_MS = 5 * MINUTE_MS;
const PAUSE_HOECHSTENS = 60;

export interface Mitteilung {
  titel: string;
  text: string;
  pfad: string;
}

/** Schickt eine Anfrage an den Dienst des Browsers; ersetzbar im Test */
export type Senden = (adresse: string, init: RequestInit) => Promise<{ status: number }>;
type Abo = typeof p.$inferSelect;
/** „weg“: Das Gerät gibt es nicht mehr. Sonst der Grund, warum die Mitteilung noch einmal hinausgehen muss */
type Ergebnis = { art: "ok" } | { art: "weg" } | { art: "spaeter"; grund: string };

/** Mit mehreren Firmen steht deren Name davor, und ein Klick öffnet die richtige */
const inhalt = ({ titel, text, pfad }: Mitteilung): string => JSON.stringify({ titel: mitFirmenname(titel), text, pfad: firmenPfad() + pfad });

async function anGeraet(abo: Abo, paar: Schluesselpaar, mitteilung: Mitteilung, senden: Senden): Promise<Ergebnis> {
  const zugang = gespeicherterZugang(abo.ciphertext);
  const ziel = zugang ? (JSON.parse(zugang) as Ziel) : null;
  if (!ziel || !istPunkt(ziel.p256dh)) return { art: "weg" };
  try {
    const { status } = await senden(ziel.adresse, {
      method: "POST",
      headers: {
        Authorization: ausweis(ziel.adresse, paar, baseUrl().replace(/^http:/, "https:")),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(12 * 3600),
        Urgency: "normal",
      },
      body: new Uint8Array(verschluessele(inhalt(mitteilung), ziel)),
      redirect: "manual",
      signal: AbortSignal.timeout(ZEITLIMIT_MS),
    });
    if (status >= 200 && status < 300) return { art: "ok" };
    // Abgemeldet, App entfernt oder Erlaubnis entzogen
    return status === 404 || status === 410 ? { art: "weg" } : { art: "spaeter", grund: `Der Dienst antwortet mit ${status}` };
  } catch (cause) {
    return { art: "spaeter", grund: errorCause(cause) };
  }
}

/** Stellt alles Neue einer Person bei jedem ihrer Geräte an; ohne Gerät ist es damit erledigt */
async function stelleAn(userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const neu = await tx
      .update(b)
      .set({ pushOffen: false })
      .where(and(eq(b.userId, userId), b.pushOffen))
      .returning({ id: b.id });
    if (neu.length === 0) return;
    const ids = sql.param(neu.map(({ id }) => id));
    await tx
      .update(p)
      .set({ wartet: sql`${p.wartet} || ${ids}::uuid[]` })
      .where(eq(p.userId, userId));
  });
}

const faellig = (jetzt: Date) => and(sql`cardinality(${p.wartet}) > 0`, or(isNull(p.naechsterAt), lte(p.naechsterAt, jetzt)));

interface Sendung {
  ids: string[];
  mitteilung: Mitteilung;
}

function sendungen(zeilen: readonly (Mitteilung & { id: string })[]): Sendung[] {
  if (zeilen.length <= EINZELN_BIS) return zeilen.map(({ id, ...mitteilung }) => ({ ids: [id], mitteilung }));
  const titel = zeilen.slice(0, EINZELN_BIS).map((zeile) => zeile.titel);
  return [{ ids: zeilen.map(({ id }) => id), mitteilung: { titel: `${zeilen.length} Neuigkeiten`, text: titel.join("\n"), pfad: "/benachrichtigungen" } }];
}

const ohne = (ids: readonly string[]) => sql`array(select unnest(${p.wartet}) except select unnest(${sql.param([...ids])}::uuid[]))`;

/** Schickt einem Gerät, was dort wartet und die Person noch sehen darf und nicht schon gelesen hat; true, wenn etwas ankam */
async function bediene(id: string, person: Person, paar: Schluesselpaar, jetzt: Date, senden: Senden): Promise<boolean> {
  const [abo] = await db
    .update(p)
    .set({ naechsterAt: new Date(jetzt.getTime() + UEBERNAHME_MS) })
    .where(and(eq(p.id, id), faellig(jetzt)))
    .returning();
  if (!abo) return false;
  const zeilen = await db
    .select({ id: b.id, titel: b.titel, text: b.text, pfad: b.pfad })
    .from(b)
    .where(and(eq(b.userId, person.id), inArray(b.id, abo.wartet), isNull(b.gelesenAt), gt(b.erstelltAt, sql`now() - ${HOECHSTENS}`)))
    .orderBy(asc(b.erstelltAt), asc(b.id));
  const offen = sendungen(await nurSichtbare(person, zeilen));
  for (const [stelle, { mitteilung }] of offen.entries()) {
    const ergebnis = await anGeraet(abo, paar, mitteilung, senden);
    if (ergebnis.art === "ok") continue;
    if (ergebnis.art === "weg") {
      await db.delete(p).where(eq(p.id, id));
      return stelle > 0;
    }
    logFailure("Mitteilung an ein Gerät", ergebnis.grund);
    const bleibt = new Set(offen.slice(stelle).flatMap(({ ids }) => ids));
    const pause = Math.min(2 ** abo.versuche, PAUSE_HOECHSTENS) * MINUTE_MS;
    await db
      .update(p)
      .set({
        wartet: ohne(abo.wartet.filter((wartend) => !bleibt.has(wartend))),
        versuche: Math.min(abo.versuche + 1, 10),
        naechsterAt: new Date(jetzt.getTime() + pause),
        fehler: ergebnis.grund.slice(0, 200),
      })
      .where(eq(p.id, id));
    return stelle > 0;
  }
  await db
    .update(p)
    .set({ wartet: ohne(abo.wartet), versuche: 0, naechsterAt: null, ...(offen.length > 0 ? { fehler: "", zuletztAt: sql`now()` } : {}) })
    .where(eq(p.id, id));
  return offen.length > 0;
}

/** Jede Minute: hinaus, was vorgemerkt ist oder noch wartet; in der Ruhezeit einer Person bis zu ihrem Ende nichts. Zählt die erreichten Geräte */
export async function versendePush(jetzt = new Date(), senden: Senden = fetch): Promise<number> {
  await db
    .update(b)
    .set({ pushOffen: false })
    .where(and(b.pushOffen, lt(b.erstelltAt, sql`now() - ${HOECHSTENS}`)));
  const neu = await db.selectDistinct({ id: b.userId }).from(b).where(and(b.pushOffen));
  const wartend = await db.selectDistinct({ id: p.userId }).from(p).where(faellig(jetzt));
  const betroffen = new Set([...neu, ...wartend].map(({ id }) => id));
  if (betroffen.size === 0) return 0;
  const erlaubt = new Map((await personen()).map((person) => [person.id, person]));
  const { hour } = berlinDateHour(jetzt);
  // let: Zahl der Geräte, die etwas bekommen haben
  let erreicht = 0;
  for (const userId of betroffen) {
    const { ruheVon, ruheBis } = await ladeWahl(userId);
    if (inRuhezeit(hour, ruheVon, ruheBis)) continue;
    await stelleAn(userId);
    const person = erlaubt.get(userId);
    if (!person) continue;
    const geraete = await db
      .select({ id: p.id })
      .from(p)
      .where(and(eq(p.userId, userId), faellig(jetzt), await mitSitzung()));
    if (geraete.length === 0) continue;
    const paar = await schluesselpaar();
    // Ein Gerät, an dem etwas Unerwartetes scheitert, hält die anderen nicht auf
    const ergebnisse = await Promise.allSettled(geraete.map(({ id }) => bediene(id, person, paar, jetzt, senden)));
    for (const ergebnis of ergebnisse) if (ergebnis.status === "rejected") logFailure("Mitteilung an ein Gerät", errorCause(ergebnis.reason));
    erreicht += ergebnisse.filter((ergebnis) => ergebnis.status === "fulfilled" && ergebnis.value).length;
  }
  return erreicht;
}

/** Zum Ausprobieren, gleich und auch in der Ruhezeit */
export async function sendeProbe(userId: string, senden: Senden = fetch): Promise<void> {
  const probe = { titel: "OpenBuch", text: "So kommen deine Mitteilungen an.", pfad: "/benachrichtigungen" };
  const abos = await db
    .select()
    .from(p)
    .where(and(eq(p.userId, userId), await mitSitzung()));
  if (abos.length === 0) throw new UserError("Auf keinem Gerät sind Mitteilungen eingeschaltet.");
  const paar = await schluesselpaar();
  const ergebnisse = await Promise.all(
    abos.map(async (abo) => {
      const ergebnis = await anGeraet(abo, paar, probe, senden);
      if (ergebnis.art === "weg") await db.delete(p).where(eq(p.id, abo.id));
      if (ergebnis.art === "spaeter") logFailure("Mitteilung an ein Gerät", ergebnis.grund);
      return ergebnis.art === "ok";
    }),
  );
  if (!ergebnisse.includes(true)) throw new UserError("Kein Gerät war erreichbar. Schalte die Mitteilungen dort aus und wieder ein.");
}
