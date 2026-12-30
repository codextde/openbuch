import { AsyncLocalStorage } from "node:async_hooks";
import { DIRECT_BOOKING_TEXT, EXPENSE_CATEGORIES } from "@haben/core";
import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import type { Bereich } from "../../openbuch/rechte/bereiche.ts";
import { hatRecht } from "./konto.ts";
import protokoll from "./protokoll.json";

/*
 * Was jemand in Journal, Kontenblatt, Suche und Exporten sieht, wo Zeilen mehrerer Bereiche zusammenkommen. Die Anfrage bringt
 * ihre Sicht mit (middleware.ts, lese-route.ts); ohne Anfrage, etwa beim Backup, gilt die volle.
 */

/** Ob die Person einen Bereich ansehen darf oder Inhaber ist */
export type Sicht = (was: "inhaber" | Bereich) => boolean;

export const VOLLE_SICHT: Sicht = () => true;

export const sichtVon =
  (user: Parameters<typeof hatRecht>[0]): Sicht =>
  (was) =>
    was === "inhaber" ? (user.konto ?? user.role) === "inhaber" : hatRecht(user, was, "lesen");

/** Prozessweit wie der Nur-Lesen-Rahmen (db/actor.ts): Im Build gibt es diese Datei zweimal */
const SCOPE = Symbol.for("openbuch.sicht");
const store = globalThis as { [SCOPE]?: AsyncLocalStorage<Sicht> };
store[SCOPE] ??= new AsyncLocalStorage<Sicht>();
const rahmen = store[SCOPE];

export const mitSicht = <T>(sicht: Sicht, work: () => T): T => rahmen.run(sicht, work);
export const sichtDerAnfrage = (): Sicht => rahmen.getStore() ?? VOLLE_SICHT;

/**
 * Buchungstexte zum Lohn nennen die Person: „Lohn Mai 2026 · Jan Muster“ bei der Abrechnung (lohn/buchung.ts, auch in Storno und
 * Umlage), „Jan Muster · Lohn/Gehalt“ bei der Zahlung. Gespeichert bleibt der Text, wie er gebucht ist.
 */
const wortlaut = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LOHNZAHLUNG = [
  DIRECT_BOOKING_TEXT.lohn,
  DIRECT_BOOKING_TEXT.vermoegensbildung,
  DIRECT_BOOKING_TEXT.lohnEinbehalt,
  DIRECT_BOOKING_TEXT.lohnVorschuss,
  EXPENSE_CATEGORIES.loehneDirekt.label,
];
const ABRECHNUNG = String.raw`(Lohn [^ ]+ \d{4}) · .*$`;
const ZAHLUNG = String.raw`^((?:Storno: )*).* · (${LOHNZAHLUNG.map(wortlaut).join("|")})$`;

/** Buchungstext für die Sicht: ohne das Recht „Lohn“ ohne die Person dahinter */
export const buchungstext = (text: string, sicht: Sicht = sichtDerAnfrage()): string =>
  sicht("lohn") ? text : text.replace(new RegExp(ABRECHNUNG, "s"), "$1").replace(new RegExp(ZAHLUNG, "s"), "$1$2");

/** Dasselbe in der Datenbank, damit die Suche nichts findet, was sie nicht zeigt */
export const buchungstextSql = (text: SQLWrapper): SQL<string> =>
  sql<string>`regexp_replace(regexp_replace(${text}, ${ABRECHNUNG}, '\\1'), ${ZAHLUNG}, '\\1\\2')`;

/**
 * Ob eine Zeile aus dem Änderungsprotokoll mit in den Export darf. protokoll.json nennt je Tabelle, wer sie sieht: „exporte“ alle,
 * die Exporte herunterladen, sonst einen Bereich oder „inhaber“. Was dort fehlt, sieht nur ein Inhaber; sicht.test.ts meldet es.
 */
export const protokollSichtbar = (tabelle: string, sicht: Sicht): boolean => {
  const wer = Object.hasOwn(protokoll, tabelle) ? (protokoll as Readonly<Record<string, string>>)[tabelle]! : "inhaber";
  return wer === "exporte" || sicht(wer as "inhaber" | Bereich);
};
