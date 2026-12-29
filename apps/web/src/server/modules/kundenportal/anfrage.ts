import type { z } from "zod";
import { readBodyLimited } from "../../body-limit.ts";
import { env } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { type DocumentLink, GRENZE_ANTWORT, GRENZE_BERECHNEN, loadPortalSettings, portalOrigin, versuchZaehlen } from "../kundenlinks/index.ts";
import { schreibsperre } from "../../nur-lesen.ts";
import { ZahlungVeraltetError } from "../online-zahlung/index.ts";
import { VeraltetError } from "./antwort.ts";
import { freigabe } from "./zugang.ts";

/*
 * Rahmen für schreibende Anfragen an das Kundenportal: nur JSON von der eigenen Seite, klein, geprüft, mit Freigabe des Links und
 * begrenzt je Link. Meldungen sind Schlüssel, die die Seite in ihrer Sprache zeigt; Einzelheiten stehen nur im Server-Log.
 */

const MAX_BODY = 400_000;

const antwort = (status: number, fehler: string, extra: object = {}) => Response.json({ fehler, ...extra }, { status });

/** Browser nennen Sec-Fetch-Site, ältere Origin. JSON kann eine fremde Seite ohne Zustimmung des Servers gar nicht schicken */
async function vonDerSeite(request: Request): Promise<boolean> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return false;
  const seite = request.headers.get("sec-fetch-site");
  if (seite) return seite === "same-origin";
  const origin = request.headers.get("origin");
  return origin === null || origin === new URL(env().BETTER_AUTH_URL).origin || origin === portalOrigin(await loadPortalSettings());
}

type Gelesen<T> = { daten: T } | { ablehnung: Response };

/** Liest und prüft den Body; ohne Blick auf den Link, damit sich über ihn nichts verrät */
export async function portalEingabe<S extends z.ZodType>(request: Request, schema: S): Promise<Gelesen<z.output<S>>> {
  if (!(await vonDerSeite(request))) return { ablehnung: antwort(403, "herkunft") };
  const body = await readBodyLimited(request, MAX_BODY);
  if (!body) return { ablehnung: antwort(413, "zu_gross") };
  const text = new TextDecoder().decode(body);
  const geprueft = schema.safeParse(alsJson(text));
  if (geprueft.success) return { daten: geprueft.data };
  const { path } = geprueft.error.issues[0]!;
  return { ablehnung: antwort(400, "eingabe", { feld: String(path[0] ?? "") }) };
}

function alsJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

interface Schritt<T> {
  link: DocumentLink;
  daten: T;
}

/** Eine Anfrage hinter der Freigabe. `rechnen` ändert nichts und darf öfter; alles andere achtet auf den Nur-Lesen-Betrieb */
export async function portalAnfrage<S extends z.ZodType>(
  request: Request,
  token: string,
  schema: S,
  arbeit: (schritt: Schritt<z.output<S>>) => Promise<object>,
  art: "antworten" | "rechnen" = "antworten",
): Promise<Response> {
  const eingabe = await portalEingabe(request, schema);
  if ("ablehnung" in eingabe) return eingabe.ablehnung;
  const zugang = await freigabe(request.headers, token);
  if (zugang.art !== "offen") return antwort(403, "zugang");
  if (art === "antworten" && schreibsperre()) return antwort(403, "nur_lesen");
  if (!(await versuchZaehlen(art === "rechnen" ? GRENZE_BERECHNEN : GRENZE_ANTWORT, zugang.link.id))) return antwort(429, "zu_viele");
  try {
    return Response.json(await arbeit({ link: zugang.link, daten: eingabe.daten }));
  } catch (error) {
    if (error instanceof VeraltetError || error instanceof ZahlungVeraltetError) return antwort(409, "veraltet");
    if (error instanceof UserError) return antwort(400, "abgelehnt");
    throw error;
  }
}
