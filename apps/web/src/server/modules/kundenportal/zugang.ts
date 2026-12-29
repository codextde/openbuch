import { randomInt } from "node:crypto";
import { rateLimitKey } from "@speicherstadt/auth-security/ip";
import { eq, sql } from "drizzle-orm";
import { clientIp } from "../../client-ip.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { portalCodes } from "../../db/openbuch/kundenportal.ts";
import {
  alteVersucheLoeschen,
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

/** Adresse des Anfragenden für die Zähler, bei IPv6 das Netz /64 */
export const anfrageIp = (request: Request) => rateLimitKey(clientIp(request) ?? "") ?? "unbekannt";

async function mindestens<T>(work: Promise<T>): Promise<T> {
  const [result] = await Promise.all([work, new Promise((fertig) => setTimeout(fertig, MINDESTDAUER_MS))]);
  return result;
}

async function stimmt(link: DocumentLink | null, eingabe: string): Promise<boolean> {
  // Auch ohne Link rechnen: Der Vergleich kostet so dasselbe
  if (!link) return gleich(portalHmac("code", eingabe), portalHmac("leer", eingabe));
  if (link.challenge === "plz") {
    const plz = plzNormal((await belegFakten(belegOf(link), db))?.buyer?.plz ?? "");
    return plz !== "" && gleich(plzNormal(eingabe), plz);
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
  if (!(await stimmt(link, eingabe)) || !link) return { art: "falsch" };
  await Promise.all([versuchErstatten(GRENZE_IP, ip), versucheLoeschen(GRENZE_LINK, hash), versucheLoeschen(GRENZE_LINK_GESAMT, hash)]);
  if (!(await linkOffen(link))) return { art: "abgelaufen" };
  await withActor(PORTAL_ACTOR, async (tx) => {
    await linkEvent(tx, link.id, "geoeffnet");
    await tx.delete(portalCodes).where(eq(portalCodes.linkId, link.id));
  });
  return { art: "offen", link };
}

/** Öffnet den Beleg mit Postleitzahl oder Code */
export async function linkOeffnen(request: Request, token: string, eingabe: string): Promise<OeffnenErgebnis> {
  if (!challengeOf(token)) return mindestens(Promise.resolve({ art: "falsch" as const }));
  await alteVersucheLoeschen();
  const work = pruefen(anfrageIp(request), token, eingabe);
  return (await work).art === "offen" ? work : mindestens(work);
}

/**
 * Fordert einen Einmalcode an. Die Antwort ist immer dieselbe und wartet nicht auf den Versand; ob es den Link gibt und wohin
 * der Code geht, verrät sie nicht. false nur, wenn die Grenze erreicht ist, auch das für jedes Token gleich.
 */
export async function codeAnfordern(request: Request, token: string): Promise<boolean> {
  return mindestens(
    (async () => {
      if (challengeOf(token) !== "code") return true;
      if (!(await versuchZaehlen(GRENZE_CODE_IP, anfrageIp(request))) || !(await versuchZaehlen(GRENZE_CODE_LINK, tokenHash(token)))) return false;
      const link = await findLink(token);
      if (link && (await linkOffen(link))) {
        neuerCode(link).catch((error: unknown) => console.error("Kundenportal: Einmalcode ließ sich nicht senden", error));
      }
      return true;
    })(),
  );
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
  return [`/k/${token}`, `/api/k/${token}`].map(
    (pfad) => `${COOKIE}=${bis}.${siegel(token, bis)}; Path=${pfad}; Max-Age=${GILT_SEKUNDEN}; HttpOnly; SameSite=Lax${sicher ? "; Secure" : ""}`,
  );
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
