import { createHash, randomBytes } from "node:crypto";
import { expect } from "vitest";
import { APP_CLIENT_ID, APP_RECHTE, APP_REDIRECT } from "../../../openbuch/app/vertrag.ts";
import type { Rolle } from "../../../lib/rollen.ts";

/* Helfer für die Postgres-Tests der OpenBuch-App: verbinden wie auf der Zustimmungsseite, Endpunkte aufrufen, Web-Ansicht öffnen */

export const KENNUNG = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 OpenBuchApp/1.0.0 (ios)";

// let: Die Module lesen die Verbindung zur Datenbank beim Import, also erst nach setupTestDb
let module: Awaited<ReturnType<typeof laden>> | undefined;
// let: jede Anfrage von einer eigenen Adresse, damit die Grenze je Adresse nur greift, wo es geprüft wird
let ip = 0;

async function laden() {
  return {
    mcp: await import("../mcp/index.ts"),
    app: await import("./index.ts"),
    geraete: await import("../../app-geraete.ts"),
    sitzung: await import("../../app-sitzung.ts"),
    rollen: await import("../../rollen.ts"),
  };
}
export async function appModule() {
  module ??= await laden();
  return module;
}

export const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
};

/** POST /api/oauth/token mit einem Formular, wie die App es schickt */
export async function token(form: Record<string, string>, now?: Date) {
  const { mcp } = await appModule();
  const headers = { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `10.9.2.${++ip % 250}` };
  const antwort = await mcp.handleToken(
    new Request("http://localhost:3000/api/oauth/token", { method: "POST", headers, body: new URLSearchParams(form).toString() }),
    now,
  );
  return { status: antwort.status, body: (await antwort.json()) as Record<string, string | number> };
}

export const anfrage = (challenge: string, rest: Record<string, string> = {}) => ({
  response_type: "code",
  client_id: APP_CLIENT_ID,
  redirect_uri: APP_REDIRECT,
  scope: APP_RECHTE.join(" "),
  state: "s-1",
  code_challenge: challenge,
  code_challenge_method: "S256",
  ...rest,
});

/** Sitzungen im Browser, aus denen `person` zustimmt; an der Kennung erkennen Tests, die Sitzungen zählen, dass sie nicht gemeint sind */
export const ZUSTIMMUNG = "zustimmung-";

/** Wer zustimmt, mit den Rechten, die gerade gespeichert sind, und einer Sitzung im Browser */
export async function person(id: string, role: Rolle, rest: Partial<import("../mcp/index.ts").Zustimmender> = {}) {
  const { rechteDerSitzung } = await import("../../rechte/sitzung.ts");
  const { db, schema } = await import("../../db/index.ts");
  const { inZentrale } = await import("../../firmen/kontext.ts");
  const sitzung = ZUSTIMMUNG + randomBytes(8).toString("hex");
  const werte = { id: sitzung, token: sitzung, userId: id, createdAt: new Date(), updatedAt: new Date(), expiresAt: new Date(Date.now() + 3_600_000) };
  await inZentrale(() => db.insert(schema.session).values(werte));
  return { id, role, signedInAt: new Date(), stark: false, inApp: false, sitzung, ...(await rechteDerSitzung(id, role, false)), ...rest };
}

/** Zustimmung im Browser; zurück kommt, was die App zum Einlösen braucht */
export async function stimmeZu(wer: Awaited<ReturnType<typeof person>>, geraet = "iPhone von Ina") {
  const { mcp } = await appModule();
  const { verifier, challenge } = pkce();
  const url = new URL(await mcp.entscheideAppAnfrage(anfrage(challenge), geraet, wer, true));
  expect(url.href.split("?")[0]).toBe(APP_REDIRECT);
  const code = url.searchParams.get("code")!;
  return { grant_type: "authorization_code", code, code_verifier: verifier, client_id: APP_CLIENT_ID, redirect_uri: APP_REDIRECT };
}

export interface TestVerbindung {
  id: string;
  access: string;
  refresh: string;
  scope: string;
}

/** Vom Klick auf „Verbinden“ bis zu den Tokens */
export async function verbinde(wer: Awaited<ReturnType<typeof person>>, geraet = "iPhone von Ina"): Promise<TestVerbindung> {
  const { geraete } = await appModule();
  const { status, body } = await token(await stimmeZu(wer, geraet));
  expect(status, JSON.stringify(body)).toBe(200);
  const [neuestes] = (await geraete.geraeteDerFirma()).sort((a, b) => b.verbundenAt.getTime() - a.verbundenAt.getTime());
  return { id: neuestes!.id, access: String(body.access_token), refresh: String(body.refresh_token), scope: String(body.scope) };
}

/** POST /api/oauth/revoke mit Access- oder Refresh-Token */
export async function widerrufe(vorgelegt: string) {
  const { mcp } = await appModule();
  const headers = { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `10.9.3.${++ip % 250}` };
  const body = new URLSearchParams({ client_id: APP_CLIENT_ID, token: vorgelegt }).toString();
  return mcp.handleRevoke(new Request("http://localhost:3000/api/oauth/revoke", { method: "POST", headers, body }));
}

export const erneuere = (refresh_token: string, now?: Date) => token({ grant_type: "refresh_token", refresh_token, client_id: APP_CLIENT_ID }, now);

/** Ruft einen Endpunkt unter /api/app/ auf; `body` als JSON */
export async function rufe(
  name: "info" | "sitzung" | "kennzahlen" | "mitteilungen" | "verbindung" | "trennen",
  access: string | null,
  { body, query = "" }: { body?: unknown; query?: string } = {},
) {
  const { app } = await appModule();
  const handler = {
    info: app.infoAnfrage,
    sitzung: app.sitzungAnfrage,
    kennzahlen: app.kennzahlenAnfrage,
    mitteilungen: app.mitteilungenAnfrage,
    verbindung: app.verbindungAnfrage,
    trennen: app.trennenAnfrage,
  }[name];
  const method = { sitzung: "POST", trennen: "DELETE" }[name as string] ?? "GET";
  const antwort = await handler(
    new Request(`http://localhost:3000/api/app/${name}${query}`, {
      method,
      headers: { "x-forwarded-for": `10.9.0.${++ip % 250}`, ...(access ? { authorization: `Bearer ${access}` } : {}) },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  const text = await antwort.text();
  // biome-ignore lint/suspicious/noExplicitAny: Die Tests greifen in beliebige Antworten
  return { status: antwort.status, json: (text ? JSON.parse(text) : null) as any };
}

/** Öffnet die Einmaladresse wie die Web-Ansicht der App */
export async function oeffne(url: string, kopf: Record<string, string> = {}) {
  const { app } = await appModule();
  const antwort = await app.oeffnenAnfrage(new Request(url, { headers: { "user-agent": KENNUNG, "x-forwarded-for": `10.9.1.${++ip % 250}`, ...kopf } }));
  const cookie = antwort.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { status: antwort.status, ziel: antwort.headers.get("location"), cookie, setCookie: antwort.headers.get("set-cookie") ?? "", antwort };
}

/** Token → Einmaladresse → angemeldete Web-Ansicht */
export async function webAnsicht(access: string, ziel?: string) {
  const { status, json } = await rufe("sitzung", access, ziel === undefined ? {} : { body: { ziel } });
  expect(status, JSON.stringify(json)).toBe(200);
  return oeffne(json.url);
}

export async function angemeldet(cookie: string) {
  const { rollen } = await appModule();
  return rollen.sessionUser(new Headers({ cookie }));
}
