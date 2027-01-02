import { gesamteUmgebung } from "../env.ts";
import { alleFirmen, type Firma, HAUPTFIRMA, inFirma, mehrereFirmen, pfadZu, ZENTRALE } from "./kontext.ts";
import { ALLE_FIRMEN, TEILEN_OHNE_FIRMA } from "../../openbuch/firmen/pfad.ts";
import { alsAenderung, umzugAbwarten } from "./umzug.ts";
import { firmenBereit } from "./verzeichnis.ts";
import { firmenVon, offeneFirmen } from "./zugang.ts";

/*
 * Wählt zu jeder Anfrage die Firma, nur aus der Adresse: /f/<kennung>/… Der Rest der App bekommt die Adresse ohne diesen Anfang
 * und merkt davon nichts. Ohne ihn geht es zu den Seiten der Anmeldung (Zentrale), bei Seiten auf die passende Firma und bei
 * Schnittstellen zur ersten: Ihre Adressen von früher gelten weiter. Mit nur einer Firma ändert sich keine Adresse.
 *
 * Welche Firmen es gibt, erfährt nur, wer hinein darf: Eine erfundene Kennung läuft durch dieselbe App wie eine Firma ohne Zugang, in
 * der Zentrale, wo sie nichts findet. Keine Weiterleitung nennt ohne Anmeldung eine Kennung.
 */

type Weiter = (request: Request) => Response | Promise<Response>;

export const FIRMEN_COOKIE = "openbuch_firma";
const JAHR_SEKUNDEN = 31_536_000;

/** Anmeldung, Verzeichnis der Firmen, die eingebaute Hilfe und was der Betreiber abruft: gehört zu keiner Firma */
const OHNE_FIRMA =
  /^\/(api\/auth|api\/health|api\/metrics|api\/betreiber|_serverFn|firmen|login|setup|sso|passwort-vergessen|passwort-neu|konto-link|hilfe|assets|fonts|manifest\.webmanifest|robots\.txt|sw\.js|favicon\.svg|apple-touch-icon\.png)(\/|$)/;
/** Nur unter der eigenen Adresse, nie unter der einer Firma */
const NUR_OHNE_FIRMA = /^\/firmen(\/|$)/;
/** Tokens in der Adresse oder im Kopf entscheiden selbst; ihre Adressen von vor der zweiten Firma gehören der ersten und bleiben ohne Anfang */
const SEITE_MIT_TOKEN = /^\/(k|einladung|oauth|hochladen|app)(\/|$)/;
const MIT_TOKEN = /^\/api\/(k|v1|app|mcp|carddav|eingang|oauth|fristen\/kalender|beleg-upload)(\/|$)|^\/\.well-known(\/|$)/;
/** Die App von vor der zweiten Firma teilt ohne Firma; die je Firma installierte nennt sie selbst (server/manifest.ts) */
const TEILEN = /^\/api\/(hochladen|teilen|belege\/teilen)$/;
/** Ein Scan vom Gerät trägt die Adresse seiner Firma (openbuch/scanner); ohne Anfang ist er älter als die zweite */
const SCAN = /^\/api\/belege\/scan$/;
const KENNUNG = /^[a-z0-9-]{1,40}$/;
/** RFC 8414 und 9728: /.well-known/<dienst>/f/<kennung>/… */
const WELL_KNOWN = /^(\/\.well-known\/[a-z-]+)\/f\/([^/]+)(\/.*)?$/;

const zuKennung = (kennung: string | undefined): Firma | undefined => alleFirmen().find((firma) => firma.kennung === kennung);
const erste = (): Firma => alleFirmen().find(({ nr }) => nr === HAUPTFIRMA.nr) ?? HAUPTFIRMA;

function zerlegen(pathname: string): { kennung: string; rest: string } | null {
  const bekannt = WELL_KNOWN.exec(pathname);
  if (bekannt) return { kennung: bekannt[2]!, rest: bekannt[1]! + (bekannt[3] ?? "") };
  const treffer = /^\/f\/([^/]+)(\/.*)?$/.exec(pathname);
  return treffer ? { kennung: treffer[1]!, rest: treffer[2] || "/" } : null;
}

/** Pfad der Seite, von der die Anfrage kommt; nur von der eigenen Adresse */
function pfadDerSeite(request: Request): string {
  const referer = request.headers.get("referer");
  if (!referer || !URL.canParse(referer)) return "";
  const seite = new URL(referer);
  const eigene = [new URL(request.url).host, new URL(gesamteUmgebung().BETTER_AUTH_URL).host, request.headers.get("host")];
  return eigene.includes(seite.host) ? seite.pathname : "";
}

const firmaDerSeite = (request: Request): Firma | undefined => zuKennung(zerlegen(pfadDerSeite(request))?.kennung);

const zuletztGeoeffnet = (request: Request): string | undefined =>
  new RegExp(`(?:^|;\\s*)${FIRMEN_COOKIE}=([a-z0-9-]+)`).exec(request.headers.get("cookie") ?? "")?.[1];

/** Dieselbe Anfrage ohne den Anfang der Firma; `runtime` trägt die Verbindung für client-ip.ts */
function ohneAnfang(request: Request, url: URL, pathname: string): Request {
  const neu = new URL(url);
  neu.pathname = pathname;
  const kopie = new Request(neu, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    redirect: "manual",
    duplex: "half",
  } as RequestInit);
  const { runtime } = request as { runtime?: unknown };
  return runtime === undefined ? kopie : Object.assign(kopie, { runtime });
}

/** Weiterleitungen innerhalb der App behalten die Firma; fremde Ziele und Seiten ohne Firma bleiben */
function ziel(location: string, anfrage: URL, pfad: string): string {
  if (!URL.canParse(location, anfrage)) return location;
  const url = new URL(location, anfrage);
  const eigene = [anfrage.origin, new URL(gesamteUmgebung().BETTER_AUTH_URL).origin].includes(url.origin);
  if (!eigene || zerlegen(url.pathname) || /^\/(api\/auth|firmen|assets)(\/|$)/.test(url.pathname)) return location;
  return pfad + url.pathname + url.search + url.hash;
}

/**
 * Der Inhalt einer Antwort entsteht oft erst beim Lesen, ein ZIP etwa Datei für Datei. Gelesen wird außerhalb der Anfrage, deshalb
 * bekommt jeder Schritt die Firma mit.
 */
function imRahmen(antwort: Response, firma: Firma, pfad?: string): Response {
  if (!antwort.body) return antwort;
  const leser = antwort.body.getReader();
  const inhalt = new ReadableStream<Uint8Array>(
    {
      pull: (stelle) =>
        inFirma(
          firma,
          async () => {
            const { done, value } = await leser.read();
            if (done) stelle.close();
            else stelle.enqueue(value);
          },
          pfad,
        ),
      cancel: (grund) => inFirma(firma, () => leser.cancel(grund), pfad),
    },
    { highWaterMark: 0 },
  );
  return new Response(inhalt, antwort);
}

/** Führt die Anfrage in der Firma aus und liest dort auch die Antwort */
const beantworten = async (firma: Firma, work: () => Response | Promise<Response>, pfad?: string): Promise<Response> =>
  imRahmen(await inFirma(firma, work, pfad), firma, pfad);

const istSeite = (antwort: Response): boolean => antwort.status === 200 && (antwort.headers.get("content-type") ?? "").startsWith("text/html");

/** Führt die Anfrage in der Firma aus; die Antwort behält den Anfang ihrer Adresse und merkt sich die zuletzt geöffnete */
async function inDerFirma(firma: Firma, work: () => Response | Promise<Response>, request: Request, anfrage: URL): Promise<Response> {
  const pfad = `/f/${firma.kennung}`;
  const antwort = await beantworten(firma, work, pfad);
  const location = antwort.headers.get("location");
  const neuesZiel = location && ziel(location, anfrage, pfad);
  const merken = istSeite(antwort) && request.headers.get("sec-fetch-dest") !== "iframe" && zuletztGeoeffnet(request) !== firma.kennung;
  if (neuesZiel === location && !merken) return antwort;
  const neu = new Response(antwort.body, antwort);
  if (neuesZiel) neu.headers.set("location", neuesZiel);
  const sicher = gesamteUmgebung().BETTER_AUTH_URL.startsWith("https:") ? "; Secure" : "";
  if (merken) neu.headers.append("set-cookie", `${FIRMEN_COOKIE}=${firma.kennung}; Path=/; Max-Age=${JAHR_SEKUNDEN}; HttpOnly; SameSite=Lax${sicher}`);
  return neu;
}

const antwortText = (status: number, text: string): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

const weiterleiten = (nach: string): Response => new Response(null, { status: 302, headers: { location: nach, "cache-control": "no-store" } });

/** Wer angemeldet ist, noch ohne Firma. Erst bei Bedarf geladen: Der Eingang des Servers soll nicht an der Anmeldung hängen */
const person = async (request: Request) => {
  const { angemeldetePerson } = await import("../rollen.ts");
  return inFirma(ZENTRALE, () => angemeldetePerson(request.headers), "");
};

/**
 * Teilen ohne Firma: Mit genau einer ist klar, wohin der Beleg gehört. Bei mehreren entscheidet niemand für die Person, auch nicht die
 * zuletzt geöffnete Firma; die Seite erklärt, wie jede ihren eigenen Eintrag im Teilen-Menü bekommt.
 */
async function teilen(request: Request, url: URL, weiter: Weiter): Promise<Response> {
  const wer = await person(request);
  if (!wer) return beantworten(ZENTRALE, () => weiter(request), "");
  const [firma, ...weitere] = await offeneFirmen(wer.id);
  if (firma && weitere.length === 0) return inDerFirma(firma, () => weiter(request), request, url);
  if (url.pathname === "/api/hochladen") return antwortText(409, TEILEN_OHNE_FIRMA);
  return new Response(null, { status: 303, headers: { location: `${ALLE_FIRMEN}?hinweis=teilen`, "cache-control": "no-store" } });
}

/** Seite ohne Firma, etwa ein altes Lesezeichen: weiter in die Firma, aus der der Klick kam, sonst in die erste, die Startseite in die zuletzt geöffnete */
async function seiteFinden(request: Request, { pathname, search }: URL): Promise<Response> {
  const wer = await person(request);
  if (!wer) return weiterleiten(pathname === "/" ? "/login" : `/login?weiter=${encodeURIComponent(pathname + search)}`);
  const seite = firmaDerSeite(request);
  // Ein eigener Link ohne Firma und ohne Herkunft (neuer Tab): Welche gemeint war, weiß nur die Person. Zur Startseite führt auch die Hilfe
  if (!seite && pathname !== "/" && request.headers.get("sec-fetch-site") === "same-origin") return weiterleiten(ALLE_FIRMEN);
  const wunsch = seite ?? (pathname === "/" ? zuKennung(zuletztGeoeffnet(request)) : undefined) ?? erste();
  const eigene = await firmenVon(wer.id);
  return weiterleiten(eigene.some(({ nr }) => nr === wunsch.nr) ? pfadZu(wunsch) + pathname + search : ALLE_FIRMEN);
}

function ohneFirma(request: Request, url: URL, weiter: Weiter): Response | Promise<Response> {
  const { pathname } = url;
  // Auf den Seiten der ersten Firma ohne Anfang rufen auch die Server Functions ohne ihn auf
  const vonTokenSeite = pathname.startsWith("/_serverFn/") && SEITE_MIT_TOKEN.test(pfadDerSeite(request));
  if (vonTokenSeite || SEITE_MIT_TOKEN.test(pathname) || MIT_TOKEN.test(pathname) || SCAN.test(pathname))
    return beantworten(erste(), () => weiter(request), "");
  if (OHNE_FIRMA.test(pathname)) return beantworten(ZENTRALE, () => weiter(request), "");
  if (TEILEN.test(pathname)) return teilen(request, url, weiter);
  if (pathname.startsWith("/api/")) {
    const seite = firmaDerSeite(request);
    // Aus einer eigenen Seite, aber ohne deren Firma: lieber eine Meldung als die Daten der falschen
    if (!seite && request.headers.get("sec-fetch-site") === "same-origin") return antwortText(409, "In der Adresse fehlt die Firma. Lade die Seite neu.");
    return beantworten(seite ?? erste(), () => weiter(request), seite && pfadZu(seite));
  }
  if (request.method !== "GET" && request.method !== "HEAD") return antwortText(404, "Nicht gefunden");
  return seiteFinden(request, url);
}

/** Antwort der App auf die Anfrage, in der Firma aus ihrer Adresse */
export async function mitFirma(request: Request, weiter: Weiter): Promise<Response> {
  const url = new URL(request.url);
  try {
    await firmenBereit();
  } catch (error) {
    console.error("Verzeichnis der Firmen", error);
    if (!OHNE_FIRMA.test(url.pathname)) return antwortText(503, "OpenBuch erreicht seine Datenbank gerade nicht.");
  }
  if (!mehrereFirmen()) {
    if (request.method === "GET" || request.method === "HEAD") return weiter(request);
    await umzugAbwarten();
    // Nach dem Umzug gilt für die wartende Anfrage dasselbe wie für jede neue
    if (!mehrereFirmen()) return alsAenderung(async () => weiter(request));
  }
  const teile = zerlegen(url.pathname);
  if (!teile) return ohneFirma(request, url, weiter);
  if (NUR_OHNE_FIRMA.test(teile.rest)) return weiterleiten(teile.rest + url.search);
  if (!KENNUNG.test(teile.kennung)) return antwortText(404, "Nicht gefunden");
  const firma = zuKennung(teile.kennung) ?? { ...ZENTRALE, kennung: teile.kennung };
  return inDerFirma(firma, () => weiter(ohneAnfang(request, url, teile.rest)), request, url);
}
