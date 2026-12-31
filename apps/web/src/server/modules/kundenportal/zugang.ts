import { randomInt } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { portalCodes } from "../../db/openbuch/kundenportal.ts";
import {
  alteVersucheLoeschen,
  anfrageIp,
  belegFakten,
  belegOf,
  challengeOf,
  codeAdressen,
  type DocumentLink,
  findLink,
  gleich,
  GRENZE_CODE_IP,
  GRENZE_CODE_LINK,
  GRENZE_IP,
  GRENZE_LINK,
  GRENZE_LINK_GESAMT,
  GRENZE_VERLAUF,
  linkEvent,
  linkOffen,
  lockLink,
  plzNormal,
  portalHmac,
  tokenHash,
  versuchErstatten,
  versucheLoeschen,
  versuchZaehlen,
} from "../kundenlinks/index.ts";
import { codeSenden } from "./mails.ts";
import { firmenPfad } from "../../firmen/kontext.ts";

/*
 * Zugang zum Beleg hinter einem Kundenlink. Vor der richtigen Postleitzahl oder dem richtigen Code antwortet das Portal für
 * jedes Token gleich, auch für ein erfundenes, abgelaufenes oder zurückgezogenes: gleiche Meldung, gleiche Grenzen, gleiche
 * Mindestdauer. Danach trägt der Browser ein signiertes Cookie, das nur unter dem Pfad dieses einen Links gilt. Mit der
 * Anmeldung in Haben hat es nichts zu tun, und die Sitzung eines Inhabers öffnet hier nichts.
 */

export const PORTAL_ACTOR = "system:kundenportal";

const COOKIE = "openbuch_k";
const GILT_SEKUNDEN = 12 * 60 * 60;
/** So lange dauert jede abgelehnte Antwort mindestens; Unterschiede in den Abfragen verschwinden darin */
const MINDESTDAUER_MS = 400;
const CODE_GILT_MINUTEN = 10;

export type OeffnenErgebnis =
  | { art: "offen"; link: DocumentLink }
  /** Die Angabe stimmte, der Link gilt aber nicht mehr */
  | { art: "abgelaufen" }
  | { art: "falsch" }
  | { art: "zu_viele"; gesperrt: boolean };

/** Läuft ab dem Aufruf, also neben der Arbeit und nicht danach: Sonst verriete die Summe, wie lange sie gedauert hat */
const mindestdauer = () => new Promise<void>((fertig) => setTimeout(fertig, MINDESTDAUER_MS));

async function stimmt(link: DocumentLink | null, eingabe: string): Promise<boolean> {
  // Auch ohne Link rechnen: Der Vergleich kostet so dasselbe
  if (!link) return gleich(portalHmac("code", eingabe), portalHmac("leer", eingabe));
  if (link.challenge === "plz") {
    const fakten = await belegFakten(belegOf(link), db);
    const passt = (plz = "") => plzNormal(plz) !== "" && gleich(plzNormal(eingabe), plzNormal(plz));
    return [passt(fakten?.buyer?.plz), passt(fakten?.auchPlz)].includes(true);
  }
  const [code] = await db
    .select({ hash: portalCodes.codeHash })
    .from(portalCodes)
    .where(sql`${portalCodes.linkId} = ${link.id} and ${portalCodes.expiresAt} > now()`);
  return gleich(portalHmac("code", `${link.id}:${eingabe.replace(/\D/g, "")}`), code?.hash ?? "");
}

/** Zählt vor der Prüfung, damit gleichzeitige Versuche alle zählen */
async function zaehlen(ip: string, hash: string): Promise<"ok" | "kurz" | "gesamt"> {
  if (!(await versuchZaehlen(GRENZE_IP, ip))) return "kurz";
  const [kurz, gesamt] = await Promise.all([versuchZaehlen(GRENZE_LINK, hash), versuchZaehlen(GRENZE_LINK_GESAMT, hash)]);
  return !gesamt ? "gesamt" : kurz ? "ok" : "kurz";
}

async function pruefen(ip: string, token: string, eingabe: string): Promise<OeffnenErgebnis> {
  const hash = tokenHash(token);
  const stand = await zaehlen(ip, hash);
  const link = await findLink(token);
  if (stand === "gesamt" && link && !link.lockedAt) await lockLink(PORTAL_ACTOR, link.id);
  if (stand !== "ok") return { art: "zu_viele", gesperrt: stand === "gesamt" };
  // Ein gesperrter Link antwortet auch nach Ablauf der Zähler wie ein erfundener, egal was eingegeben ist
  if (!(await stimmt(link, eingabe)) || !link || link.lockedAt) return { art: "falsch" };
  await Promise.all([versuchErstatten(GRENZE_IP, ip), versucheLoeschen(GRENZE_LINK, hash), versucheLoeschen(GRENZE_LINK_GESAMT, hash)]);
  if (!(await linkOffen(link))) return { art: "abgelaufen" };
  const imVerlauf = await versuchZaehlen(GRENZE_VERLAUF, `${link.id}:geoeffnet`);
  await withActor(PORTAL_ACTOR, async (tx) => {
    if (imVerlauf) await linkEvent(tx, link.id, "geoeffnet");
    await tx.delete(portalCodes).where(eq(portalCodes.linkId, link.id));
  });
  return { art: "offen", link };
}

/** Öffnet den Beleg mit Postleitzahl oder Code */
export async function linkOeffnen(request: Request, token: string, eingabe: string): Promise<OeffnenErgebnis> {
  const abgelehnt = mindestdauer();
  const ergebnis = challengeOf(token) ? await alteVersucheLoeschen().then(() => pruefen(anfrageIp(request), token, eingabe)) : { art: "falsch" as const };
  if (ergebnis.art !== "offen") await abgelehnt;
  return ergebnis;
}

/**
 * Fordert einen Einmalcode an. Die Antwort ist immer dieselbe und wartet nicht auf den Versand; ob es den Link gibt und wohin
 * der Code geht, verrät sie nicht. false nur, wenn die Grenze erreicht ist, auch das für jedes Token gleich.
 */
export async function codeAnfordern(request: Request, token: string): Promise<boolean> {
  const [erlaubt] = await Promise.all([codeAnstossen(anfrageIp(request), token), mindestdauer()]);
  return erlaubt;
}

async function codeAnstossen(ip: string, token: string): Promise<boolean> {
  if (challengeOf(token) !== "code") return true;
  if (!(await versuchZaehlen(GRENZE_CODE_IP, ip)) || !(await versuchZaehlen(GRENZE_CODE_LINK, tokenHash(token)))) return false;
  const link = await findLink(token);
  if (link && !link.lockedAt && (await linkOffen(link))) {
    neuerCode(link).catch((error: unknown) => console.error("Kundenportal: Einmalcode ließ sich nicht senden", error));
  }
  return true;
}

async function neuerCode(link: DocumentLink): Promise<void> {
  const fakten = await belegFakten(belegOf(link), db);
  if (!fakten) return;
  const [adresse] = await codeAdressen(fakten, db);
  const to = adresse ?? link.recipient;
  if (!to) return;
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const werte = { codeHash: portalHmac("code", `${link.id}:${code}`), expiresAt: new Date(Date.now() + CODE_GILT_MINUTEN * 60_000) };
  await db
    .insert(portalCodes)
    .values({ linkId: link.id, ...werte })
    .onConflictDoUpdate({ target: portalCodes.linkId, set: werte });
  await codeSenden(PORTAL_ACTOR, link, to, code, CODE_GILT_MINUTEN);
  await withActor(PORTAL_ACTOR, (tx) => linkEvent(tx, link.id, "code_gesendet"));
}

const siegel = (token: string, bis: number) => portalHmac("freigabe", `${tokenHash(token)}.${bis}`);

/** Cookies nach dem Öffnen, je eines für die Seite und ihre Schnittstelle; andere Pfade bekommen sie nie zu sehen */
export function freigabeCookies(token: string, sicher: boolean, now = Date.now()): string[] {
  const bis = Math.floor(now / 1000) + GILT_SEKUNDEN;
  return [`/k/${token}`, `/api/k/${token}`]
    .map((pfad) => firmenPfad() + pfad)
    .map((pfad) => `${COOKIE}=${bis}.${siegel(token, bis)}; Path=${pfad}; Max-Age=${GILT_SEKUNDEN}; HttpOnly; SameSite=Lax${sicher ? "; Secure" : ""}`);
}

function freigabeGueltig(headers: Headers, token: string): boolean {
  const cookies = (headers.get("cookie") ?? "").split(/;\s*/).flatMap((teil) => (teil.startsWith(`${COOKIE}=`) ? [teil.slice(COOKIE.length + 1)] : []));
  return cookies.some((wert) => {
    const [bis = "", hmac = ""] = wert.split(".");
    return /^\d{10}$/.test(bis) && Number(bis) * 1000 > Date.now() && gleich(hmac, siegel(token, Number(bis)));
  });
}

export type Freigabe = { art: "zu" } | { art: "abgelaufen" } | { art: "offen"; link: DocumentLink };

/** Stand für diese Anfrage; ohne gültiges Cookie fragt es die Datenbank gar nicht erst */
export async function freigabe(headers: Headers, token: string): Promise<Freigabe> {
  if (!challengeOf(token) || !freigabeGueltig(headers, token)) return { art: "zu" };
  const link = await findLink(token);
  if (!link) return { art: "zu" };
  return (await linkOffen(link)) ? { art: "offen", link } : { art: "abgelaufen" };
}
