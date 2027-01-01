import { eq } from "drizzle-orm";
import pkg from "../../../../../../package.json" with { type: "json" };
import { SCHNITTSTELLE } from "../../../openbuch/app/vertrag.ts";
import { appErlaubt, trenneGeraet } from "../../app-geraete.ts";
import { neuerCode, oeffnen, sitzungMoeglich, zielInFirma } from "../../app-sitzung.ts";
import { readBodyLimited } from "../../body-limit.ts";
import { db, schema } from "../../db/index.ts";
import { betrachter } from "../../rechte/betrachter.ts";
import { today } from "../../today.ts";
import { istMarke, mitteilungenFuerApp } from "../benachrichtigung/index.ts";
import { hatEigeneUnterlagen } from "../lohn/index.ts";
import { baseUrl, limited, rateLimited } from "../mcp/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { fehler, geschuetzt, json, mitRecht, mitToken, ungueltig, zuViele } from "./antwort.ts";
import { istZeitraum, kennzahlen } from "./kennzahlen.ts";

/* Die Endpunkte unter /api/app/ (docs/api-apps.md, „Die OpenBuch-App“) */

const MINUTE = 60_000;

/** GET /info: ohne Anmeldung, deshalb nichts über Firma oder Personen. Eine erfundene Firma antwortet wie eine, die die App nicht erlaubt */
export const infoAnfrage = (request: Request): Promise<Response> =>
  geschuetzt(async () => {
    if (limited(request, "app-info", 60, MINUTE)) return zuViele();
    return json({ produkt: "openbuch", version: pkg.version, schnittstelle: SCHNITTSTELLE, verbinden: await appErlaubt() });
  });

const BODY_MAX = 8 * 1024;

/** `ziel` aus dem Body; ohne Body die Startseite, undefined bei einem unlesbaren */
async function zielAus(request: Request): Promise<unknown> {
  const bytes = await readBodyLimited(request, BODY_MAX);
  if (!bytes) return undefined;
  const text = new TextDecoder().decode(bytes).trim();
  if (text === "") return "/";
  try {
    const body = JSON.parse(text) as { ziel?: unknown } | null;
    return body?.ziel ?? "/";
  } catch {
    return undefined;
  }
}

/** POST /sitzung: Einmaladresse, mit der die Web-Ansicht angemeldet ist. Je Gerät gilt nur die letzte */
export const sitzungAnfrage = (request: Request): Promise<Response> =>
  mitRecht(request, "app:sitzung", async (verbindung) => {
    if (rateLimited(`app-sitzung:${verbindung.id}`, Date.now(), 1, 30)) return zuViele();
    const ziel = zielInFirma(await zielAus(request));
    if (ziel === null) return ungueltig("ziel", "Das Ziel muss eine Seite dieser Firma sein.");
    if (!sitzungMoeglich(verbindung))
      return fehler(403, "anmeldung_noetig", "Deine letzte Anmeldung über SSO ist zu lange her. Verbinde die App neu, dann geht es weiter.");
    const { code, gueltigBis } = await neuerCode(verbindung.id, ziel);
    return json({ url: `${baseUrl()}/api/app/oeffnen?code=${encodeURIComponent(code)}`, gueltigBis: gueltigBis.toISOString() });
  });

/** GET /oeffnen: Die Adresse aus /sitzung; der Code ist die Anmeldung */
export const oeffnenAnfrage = (request: Request): Promise<Response> =>
  geschuetzt(async () => (limited(request, "app-oeffnen", 30, MINUTE) ? zuViele() : oeffnen(request)));

/** GET /kennzahlen */
export const kennzahlenAnfrage = (request: Request): Promise<Response> =>
  mitRecht(request, "uebersicht:lesen", async ({ person }) => {
    const zeitraum = new URL(request.url).searchParams.get("zeitraum") ?? "monat";
    if (!istZeitraum(zeitraum)) return ungueltig("zeitraum", "Diesen Zeitraum gibt es nicht.");
    return json(await kennzahlen(person, zeitraum, today()));
  });

/** GET /mitteilungen */
export const mitteilungenAnfrage = (request: Request): Promise<Response> =>
  mitRecht(request, "app:mitteilungen", async ({ person }) => {
    const nach = new URL(request.url).searchParams.get("nach") || null;
    if (nach !== null && !istMarke(nach)) return ungueltig("nach", "Diese Marke gibt es nicht.");
    const wer = betrachter({ ...person, unterlagen: await hatEigeneUnterlagen(person.id, today()) });
    return json(await mitteilungenFuerApp(wer, nach));
  });

/** GET /verbindung: wie die App eine von mehreren Verbindungen nennt, mehr steht nicht darin */
export const verbindungAnfrage = (request: Request): Promise<Response> =>
  mitRecht(request, null, async ({ geraet, seit, person }) => {
    const [firma, [konto]] = await Promise.all([loadCompany(), db.select({ name: schema.user.name }).from(schema.user).where(eq(schema.user.id, person.id))]);
    return json({ firma: firma.name, person: konto?.name ?? "", geraet, seit: seit.toISOString() });
  });

/** DELETE /verbindung: Das Gerät meldet sich ab, auch solange die App ausgeschaltet ist */
export const trennenAnfrage = (request: Request): Promise<Response> =>
  mitToken(request, async ({ id, verbindung }) => {
    await trenneGeraet(verbindung?.person.id ?? "system:app", id);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  });
