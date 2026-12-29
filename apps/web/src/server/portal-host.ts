import { db } from "./db/index.ts";
import { portalSettings } from "./db/openbuch/kundenportal.ts";
import { env } from "./env.ts";

/** So lange gilt der gelesene Stand; hinter mehreren Prozessen greift eine Änderung spätestens dann überall */
const GILT_MS = 30_000;
// let: zuletzt gelesene eigene Adresse, damit nicht jede Anfrage die Einstellung lädt
let stand: { host: string | null; bis: number } | null = null;

export function portalHostVergessen(): void {
  stand = null;
}

/** Eigener Host-Name des Kundenportals; null, wenn es unter der Adresse der Instanz läuft */
export async function portalHost(now = Date.now()): Promise<string | null> {
  if (stand && stand.bis > now) return stand.host;
  const [row] = await db.select({ active: portalSettings.active, baseUrl: portalSettings.baseUrl }).from(portalSettings);
  const host = row?.active && row.baseUrl ? new URL(row.baseUrl).host : null;
  stand = { host: host === new URL(env().BETTER_AUTH_URL).host ? null : host, bis: now + GILT_MS };
  return stand.host;
}
