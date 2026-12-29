import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../../env.ts";

/*
 * Token und Prüfwerte der Kundenlinks. In der Datenbank steht vom Token nur sein SHA-256, von Codes, Adressen und
 * Schlüsseln der Zähler nur ein HMAC. Jeder Zweck hat seinen eigenen Schlüssel aus BETTER_AUTH_SECRET.
 */

export type Challenge = "plz" | "code";

const VORSILBE: Record<Challenge, string> = { plz: "p", code: "c" };
const TOKEN = /^[pc][A-Za-z0-9_-]{43}$/;

/** 256 Bit Zufall; das erste Zeichen nennt die Art der Rückfrage, damit die Seite sie ohne Blick in die Datenbank kennt */
export const newToken = (challenge: Challenge) => `${VORSILBE[challenge]}${randomBytes(32).toString("base64url")}`;

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Art der Rückfrage aus dem Token; null, wenn es nicht wie eines aussieht */
export function challengeOf(token: string): Challenge | null {
  if (!TOKEN.test(token)) return null;
  return token.startsWith(VORSILBE.code) ? "code" : "plz";
}

export function portalHmac(zweck: string, wert: string): string {
  const schluessel = createHmac("sha256", env().BETTER_AUTH_SECRET).update(`openbuch-kundenportal:${zweck}`).digest();
  return createHmac("sha256", schluessel).update(wert).digest("base64url");
}

/** Vergleich in gleichbleibender Zeit; ungleich lange Werte vergleicht er über ihren Hash */
export function gleich(a: string, b: string): boolean {
  const [x, y] = [a, b].map((wert) => createHash("sha256").update(wert).digest());
  return timingSafeEqual(x!, y!);
}

/** Postleitzahl ohne Länderkürzel, Leerzeichen und Striche: „D-10115“, „10 115“ und „10115“ sind dieselbe */
export const plzNormal = (plz: string) =>
  plz
    .normalize("NFKC")
    .trim()
    .toUpperCase()
    .replace(/^[A-Z]{1,3}-(?=\d)/, "")
    .replace(/[^0-9A-Z]/g, "");
