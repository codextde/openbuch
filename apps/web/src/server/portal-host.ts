import { db } from "./db/index.ts";
import { portalSettings } from "./db/openbuch/kundenportal.ts";
import { env } from "./env.ts";
import { jeFirma } from "./firmen/kontext.ts";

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

/** Dasselbe mit der eingestellten Adresse; ohne eigene nie */
export async function amEigenenNamen(host: string | null): Promise<boolean> {
  const portal = await portalAdresse();
  return host !== null && portal !== null && istPortalHost(host, portal, new URL(env().BETTER_AUTH_URL));
}
