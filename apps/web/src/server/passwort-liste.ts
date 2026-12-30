import { createHash } from "node:crypto";
import liste from "./haeufige-passwoerter.json";

/*
 * Bekannte und leicht zu erratende Passwörter ohne Netz und Datenbank erkennen: Reihen und Wiederholungen, der eigene Name
 * und eine mitgelieferte Liste häufiger Passwörter (scripts/passwoerter/schreiben.ts).
 */

/** Groß- und Kleinschreibung macht ein bekanntes Passwort nicht besser */
export const normalisiert = (passwort: string): string => passwort.normalize("NFKC").trim().toLowerCase();
/** 48 Bit genügen bei einigen zehntausend Einträgen: Ein fremdes Passwort trifft mit weniger als eins zu einer Milliarde */
export const haeufigkeitsHash = (passwort: string): string => createHash("sha256").update(passwort).digest("base64url").slice(0, 8);

const HAEUFIG: ReadonlySet<string> = new Set(liste.hashes.join("").match(/.{8}/g));

const REIHEN = [
  "01234567890123456789",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertzuiopüasdfghjklöäyxcvbnm",
  "qwertyuiopasdfghjklzxcvbnm",
  "1qay2wsx3edc4rfv5tgb6zhn7ujm8ik9ol0p",
  "1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p",
].flatMap((reihe) => [reihe, [...reihe].reverse().join("")]);

/** So viele Zeichen am Anfang gehören zu einer Reihe wie 1234 oder qwertz; ab vier zählt es als Reihe */
function reihenlaenge(text: string): number {
  const laenge = Math.max(
    ...REIHEN.map((reihe) => Array.from({ length: text.length }, (_, i) => i + 1).findLast((n) => reihe.includes(text.slice(0, n))) ?? 0),
  );
  return laenge >= 4 ? laenge : 0;
}

/** Was nach dem Streichen aller Reihen übrig bleibt */
function ohneReihen(text: string): string {
  if (text === "") return "";
  const laenge = reihenlaenge(text);
  return laenge ? ohneReihen(text.slice(laenge)) : text[0] + ohneReihen(text.slice(1));
}

const wenigZeichen = (text: string) => new Set(text).size <= 4;

/** Ob außer Namen, Ziffern und Sonderzeichen fast nichts übrig bleibt, etwa bei „nordlicht2026!“ für nordlicht@… */
function nurAngaben(text: string, angaben: readonly string[]): boolean {
  const worte = ["openbuch", "haben", ...angaben.flatMap((angabe) => normalisiert(angabe).split(/[^\p{L}]+/u))].filter((wort) => wort.length >= 4);
  const rest = worte.reduce((bisher, wort) => bisher.replaceAll(wort, ""), text);
  return rest !== text && rest.replace(/[^\p{L}]/gu, "").length < 4;
}

export const haeufig = (passwort: string): boolean => HAEUFIG.has(haeufigkeitsHash(normalisiert(passwort)));

/** `angaben` sind Name und E-Mail des Kontos */
export function erratbar(passwort: string, angaben: readonly string[]): boolean {
  const text = normalisiert(passwort);
  return wenigZeichen(text) || ohneReihen(text).length < 4 || nurAngaben(text, angaben);
}
