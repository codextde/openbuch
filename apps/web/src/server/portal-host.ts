import { db } from "./db/index.ts";
import { portalSettings } from "./db/openbuch/kundenportal.ts";
import { gesamteUmgebung } from "./env.ts";
import { GESTOERT, wennErreichbar } from "./firmen/erreichbar.ts";
import { alleFirmen, type Firma, inFirma, jeFirma, mehrereFirmen } from "./firmen/kontext.ts";

/** So lange gilt der gelesene Stand; hinter mehreren Prozessen greift eine Änderung spätestens dann überall */
const GILT_MS = 30_000;
/** Zuletzt gelesene eigene Adresse, damit nicht jede Anfrage die Einstellung lädt */
const stand = jeFirma((): { portal: URL | null; bis: number } => ({ portal: null, bis: 0 }));

export function portalHostVergessen(): void {
  stand.bis = 0;
}

async function portalAdresse(now = Date.now()): Promise<URL | null> {
  if (stand.bis > now) return stand.portal;
  const [row] = await db.select({ active: portalSettings.active, baseUrl: portalSettings.baseUrl }).from(portalSettings);
  Object.assign(stand, { portal: row?.active && row.baseUrl ? new URL(row.baseUrl) : null, bis: now + GILT_MS });
  return stand.portal;
}

/** Antwortet die Datenbank der Firma nicht, gilt der letzte Stand */
async function portalDer(firma: Firma): Promise<URL | null> {
  const portal = await wennErreichbar(firma, () => portalAdresse());
  return portal === GESTOERT ? inFirma(firma, () => stand.portal) : portal;
}

const STANDARDPORTS = ["80", "443"];

/** Name und Port aus einem Host-Header, wie ihn die Adresse nennt: klein, ohne Punkt am Ende und ohne Standardport */
function zerlegt(host: string): { name: string; port: string } {
  const [, name = "", port = ""] = /^(.*?)\.*(?::(\d*))?$/.exec(host.trim().toLowerCase()) ?? [];
  return { name, port: STANDARDPORTS.includes(port) ? "" : port };
}

/**
 * Ob eine Anfrage an den eigenen Namen des Portals geht. Der Port zählt nicht: Ein Reverse Proxy ordnet nach dem Namen zu und
 * reicht den Header weiter, wie er kam. Nur wenn Portal und Instanz denselben Namen haben, unterscheidet er sie.
 */
export function istPortalHost(host: string, portal: URL, instanz: URL): boolean {
  const [gefragt, eigen, app] = [zerlegt(host), zerlegt(portal.host), zerlegt(instanz.host)];
  if (gefragt.name !== eigen.name) return false;
  return eigen.name !== app.name || (eigen.port !== app.port && gefragt.port === eigen.port);
}

/**
 * Dasselbe mit den eingestellten Adressen aller Firmen; ohne eigene nie. Anmeldung und „Alle Firmen“ gehören zu keiner Firma, und unter
 * dem Namen der einen darf auch die Anmeldung der anderen nicht erscheinen.
 */
export async function amEigenenNamen(host: string | null): Promise<boolean> {
  if (host === null) return false;
  const portale = mehrereFirmen() ? await Promise.all(alleFirmen().map(portalDer)) : [await portalAdresse()];
  const instanz = new URL(gesamteUmgebung().BETTER_AUTH_URL);
  return portale.some((portal) => portal !== null && istPortalHost(host, portal, instanz));
}
