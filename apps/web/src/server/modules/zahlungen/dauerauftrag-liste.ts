import { randomBytes } from "node:crypto";
import type { FintsDauerauftrag } from "@haben/import";

/*
 * Die zuletzt geholten Daueraufträge, je Person und Konto nur im Speicher. Der Browser bekommt je Dauerauftrag eine Referenz:
 * Zum Löschen verlangt die Bank ihn genau so zurück, wie sie ihn geliefert hat, und was sie bekommt, bestimmt so nie der Browser.
 */

export interface Dauerauftragszeile extends Omit<FintsDauerauftrag, "pain" | "descriptor" | "auftragsnummer"> {
  referenz: string;
  /** Sieht nach Lohn aus: nur mit dem Recht „Lohn“ zu sehen */
  lohn: boolean;
}

type Geholt = FintsDauerauftrag & { lohn: boolean };

interface Liste {
  am: Date;
  dauerauftraege: (Geholt & { referenz: string })[];
}

const LEBENSDAUER_MS = 60 * 60 * 1000;
/** Auf globalThis wie die Vorgänge des Abrufs (bank/fints-vorgang.ts) */
const KEY = Symbol.for("haben.dauerauftraege");
const store = globalThis as { [KEY]?: Map<string, Liste> };
store[KEY] ??= new Map();
const listen = store[KEY];

const schluessel = (actor: string, bankAccountId: string) => `${actor} ${bankAccountId}`;

export function geholteDauerauftraege(actor: string, bankAccountId: string): Liste | null {
  const liste = listen.get(schluessel(actor, bankAccountId));
  return liste && Date.now() - liste.am.getTime() < LEBENSDAUER_MS ? liste : null;
}

/** Merkt die Liste und gibt zurück, was der Browser davon sieht */
export function dauerauftraegeMerken(actor: string, bankAccountId: string, geholt: readonly Geholt[], am = new Date()): Dauerauftragszeile[] {
  const dauerauftraege = geholt.map((d) => ({ ...d, referenz: randomBytes(12).toString("base64url") }));
  listen.set(schluessel(actor, bankAccountId), { am, dauerauftraege });
  return dauerauftraege.map(({ pain: _, descriptor: __, auftragsnummer, loeschbar, ...d }) => ({ ...d, loeschbar: loeschbar && auftragsnummer !== null }));
}
