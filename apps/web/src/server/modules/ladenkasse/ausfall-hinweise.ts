import { and, asc, count, eq, exists, gte, isNotNull, isNull, max, notExists, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import {
  ladenkasseAusfaelle,
  ladenkasseAusfallEnden,
  ladenkasseAusfallGesehen,
  ladenkasseBons,
  ladenkassen,
  ladenkasseTse,
} from "../../db/openbuch/ladenkasse.ts";
import { today } from "../../today.ts";
import { offenerAusfall } from "./ablauf/lesen.ts";

/*
 * Was der Inhaber von einem Ausfall der TSE erfährt: eine Benachrichtigung, sobald er beginnt (modules/benachrichtigung/kasse.ts),
 * und danach ein Hinweis auf der Seite der Ladenkasse, bis er ihn gesehen hat. Die Kasse verkauft solange weiter.
 */

const a = ladenkasseAusfaelle;
const e = ladenkasseAusfallEnden;
const g = ladenkasseAusfallGesehen;

const MINUTE = 60_000;
const TAG = 24 * 60 * MINUTE;
/** Was so dicht aufeinander folgt, gehört zusammen: Dann wackelt die Verbindung, und das soll auffallen */
const ABSTAND_TAGE = 7;

export const uhrzeit = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
const nurUhrzeit = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", timeStyle: "short" });
const bisText = (von: Date, bis: Date) => (today(von) === today(bis) ? nurUhrzeit : uhrzeit).format(bis);
/** „von …, 10:00 bis 10:20“; was in derselben Minute vorbei war, „am …, 10:00 kurz“ */
const zeitraum = (von: Date, bis: Date) =>
  uhrzeit.format(von) === uhrzeit.format(bis) ? `am ${uhrzeit.format(von)} kurz` : `von ${uhrzeit.format(von)} bis ${bisText(von, bis)}`;
/** Nicht jeder Grund endet mit einem Punkt, und danach geht der Text weiter */
export const satz = (grund: string) => (/[.!?]$/.test(grund) ? grund : `${grund}.`);

const einheit = (wert: number, unit: "minute" | "hour" | "day") => new Intl.NumberFormat("de-DE", { style: "unit", unit, unitDisplay: "long" }).format(wert);
function dauerText(ms: number): string {
  const minuten = Math.max(1, Math.ceil(ms / MINUTE));
  if (minuten < 60) return einheit(minuten, "minute");
  const stunden = Math.ceil(minuten / 60);
  return stunden <= 48 ? einheit(stunden, "hour") : einheit(Math.ceil(stunden / 24), "day");
}

const OHNE_SIGNATUR = new Map([
  [0, "Alle Belege dieser Zeit sind signiert."],
  [1, "1 Beleg trägt deshalb keine Signatur."],
]);
const belegeText = (anzahl: number) => OHNE_SIGNATUR.get(anzahl) ?? `${anzahl} Belege tragen deshalb keine Signatur.`;

export interface AktuellerAusfall {
  id: string;
  tse: string;
  test: boolean;
  beginn: Date;
  ende: Date | null;
  grund: string;
  /** Belege ohne Signatur bis jetzt */
  belege: number;
  ueberEinenTag: boolean;
  /** Der wievielte dieser TSE in sieben Tagen */
  zahl: number;
}

/** Ausfälle, die andauern, und die des letzten Tages: Auch ein kurzer, der schon vorbei ist, ist eine Nachricht wert */
export async function aktuelleAusfaelle(jetzt = new Date()): Promise<AktuellerAusfall[]> {
  const inBetrieb = db
    .select({ id: ladenkassen.id })
    .from(ladenkassen)
    .where(and(eq(ladenkassen.tseId, a.tseId), isNull(ladenkassen.ausserBetriebAm)));
  const rows = await db
    .select({
      id: a.id,
      tseId: a.tseId,
      tse: ladenkasseTse.name,
      umgebung: ladenkasseTse.umgebung,
      beginn: a.beginn,
      ende: e.ende,
      grund: a.grund,
      belege: count(ladenkasseBons.vorgangId),
      zahl: sql<number>`(select count(*)::int from ${a} f where f.tse_id = ${a.tseId}
        and f.beginn between ${a.beginn} - make_interval(days => ${ABSTAND_TAGE}) and ${a.beginn})`,
    })
    .from(a)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, a.tseId))
    .leftJoin(e, eq(e.ausfallId, a.id))
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.ausfallId, a.id))
    .where(or(gte(a.beginn, new Date(jetzt.getTime() - TAG)), and(isNull(e.ausfallId), exists(inBetrieb))))
    .groupBy(a.id, ladenkasseTse.id, e.ende)
    .orderBy(asc(a.beginn));
  return Promise.all(
    rows.map(async ({ tseId, umgebung, ...row }) => ({
      ...row,
      test: umgebung !== "echt",
      // Dauert er an, zählt, woran es zuletzt lag
      grund: row.ende ? row.grund : ((await offenerAusfall(tseId))?.grund ?? row.grund),
      ueberEinenTag: row.ende === null && jetzt.getTime() - row.beginn.getTime() > TAG,
    })),
  );
}

export function ausfallMeldung({ tse, test, beginn, ende, grund, belege, ueberEinenTag, zahl }: AktuellerAusfall): { titel: string; text: string } {
  const name = `${test ? "Test-TSE" : "TSE"} „${tse}“`;
  const oft = zahl > 1 ? `, zum ${zahl}. Mal in ${ABSTAND_TAGE} Tagen` : "";
  if (ende) return { titel: `${name} war ausgefallen${oft}`, text: `Ausgefallen ${zeitraum(beginn, ende)}: ${satz(grund)} ${belegeText(belege)}` };
  const stand = belege > 0 ? ` ${belegeText(belege)}` : "";
  return {
    titel: ueberEinenTag ? `${name} seit über einem Tag ausgefallen` : `${name} ausgefallen${oft}`,
    text: `Seit ${uhrzeit.format(beginn)}: ${satz(grund)}${stand} Behebe das sofort, so lange darfst du weiterverkaufen.`,
  };
}

interface VergangenerAusfall {
  id: string;
  tseId: string;
  tse: string;
  beginn: Date;
  /** null, wenn die Kasse inzwischen an einer anderen TSE hängt: Diese nahm bis zuletzt nichts mehr an */
  ende: Date | null;
  belege: number;
  /** Ende oder der letzte Beleg ohne Signatur */
  zuletzt: Date;
}

/** Was vorbei ist und der Inhaber noch nicht gesehen hat, je TSE nach der Zeit */
async function ungesehene(): Promise<VergangenerAusfall[]> {
  const nochInGebrauch = db.select({ id: ladenkassen.id }).from(ladenkassen).where(eq(ladenkassen.tseId, a.tseId));
  const rows = await db
    .select({
      id: a.id,
      tseId: a.tseId,
      tse: ladenkasseTse.name,
      beginn: a.beginn,
      ende: e.ende,
      belege: count(ladenkasseBons.vorgangId),
      letzterBeleg: max(ladenkasseBons.beendetAm),
    })
    .from(a)
    .innerJoin(ladenkasseTse, eq(ladenkasseTse.id, a.tseId))
    .leftJoin(e, eq(e.ausfallId, a.id))
    .leftJoin(g, eq(g.ausfallId, a.id))
    .leftJoin(ladenkasseBons, eq(ladenkasseBons.ausfallId, a.id))
    .where(and(isNull(g.ausfallId), or(isNotNull(e.ausfallId), notExists(nochInGebrauch))))
    .groupBy(a.id, ladenkasseTse.id, e.ende)
    .orderBy(asc(ladenkasseTse.name), asc(a.tseId), asc(a.beginn));
  return rows.map(({ letzterBeleg, ...row }) => ({ ...row, zuletzt: row.ende ?? letzterBeleg ?? row.beginn }));
}

function vergangenText(gruppe: readonly VergangenerAusfall[]): string {
  const [erster, letzter] = [gruppe[0]!, gruppe.at(-1)!];
  const [name, von] = [`Die TSE „${erster.tse}“`, uhrzeit.format(erster.beginn)];
  const belege = belegeText(gruppe.reduce((summe, ausfall) => summe + ausfall.belege, 0));
  const oft = `${gruppe.length}-mal ausgefallen`;
  if (!letzter.ende) return `${name} ist ${gruppe.length > 1 ? `seit ${von} ${oft}` : `am ${von} ausgefallen`} und inzwischen ersetzt. ${belege}`;
  if (gruppe.length === 1) return `${name} war ${zeitraum(erster.beginn, letzter.ende)} ausgefallen. ${belege}`;
  const laengster = dauerText(Math.max(...gruppe.map(({ beginn, zuletzt }) => zuletzt.getTime() - beginn.getTime())));
  return `${name} ist zwischen ${von} und ${bisText(erster.beginn, letzter.ende)} ${oft}, jedes Mal höchstens ${laengster}. ${belege} Kommt das wieder vor, prüfe die Verbindung zur TSE.`;
}

/** Je Hinweis der Text und die Ausfälle, um die es geht */
export async function vergangeneAusfaelle(): Promise<{ text: string; ausfaelle: string[] }[]> {
  const gruppen: VergangenerAusfall[][] = [];
  for (const ausfall of await ungesehene()) {
    const gruppe = gruppen.at(-1);
    const letzter = gruppe?.at(-1);
    const dicht = letzter?.tseId === ausfall.tseId && ausfall.beginn.getTime() - letzter.zuletzt.getTime() <= ABSTAND_TAGE * TAG;
    if (gruppe && dicht) gruppe.push(ausfall);
    else gruppen.push([ausfall]);
  }
  return gruppen.map((gruppe) => ({ text: vergangenText(gruppe), ausfaelle: gruppe.map(({ id }) => id) }));
}

/** Nur, was vorbei ist: Ein Ausfall, der andauert, bleibt stehen, egal was der Bildschirm schickt */
export async function merkeAusfallGesehen(actor: string, ids: readonly string[]): Promise<void> {
  const gesehen = (await ungesehene()).filter(({ id }) => ids.includes(id));
  if (gesehen.length === 0) return;
  await withActor(actor, (tx) =>
    tx
      .insert(g)
      .values(gesehen.map(({ id }) => ({ ausfallId: id, createdBy: actor })))
      .onConflictDoNothing(),
  );
}
