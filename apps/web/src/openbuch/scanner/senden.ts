import type { Reihe, Wartender } from "./ablage.ts";

const ADRESSE = "/api/belege/scan";
/** Name des Auftrags an den Service Worker, die Reihe zu leeren (worker.ts) */
export const SYNC = "openbuch-scans";

export type Ergebnis =
  | { art: "angekommen"; beleg: string; doppelt: boolean }
  /** Kein Netz, Server nicht erreichbar oder überlastet: von selbst noch einmal */
  | { art: "spaeter" }
  | { art: "anmelden" }
  /** Der Server hat den Beleg gelesen und nimmt ihn so nicht; ein Mensch entscheidet */
  | { art: "abgelehnt"; grund: string };

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  // Ohne HTTPS fehlt crypto.subtle; dann prüft der Server nur das PDF selbst
  if (!globalThis.crypto?.subtle) return null;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Schickt einen Beleg. Angekommen ist er nur mit der ID vom Server: Die Anmeldeseite eines WLANs im Hotel antwortet auch mit
 * 200, und eine Antwort, die unterwegs verloren geht, zählt als nicht angekommen; beim nächsten Mal nennt der Server den
 * vorhandenen Beleg.
 */
export async function sende(
  { id, konto, name }: Pick<Wartender, "id" | "konto" | "name">,
  datei: Uint8Array<ArrayBuffer>,
  holen: typeof fetch = fetch,
): Promise<Ergebnis> {
  const pruefsumme = await sha256(datei);
  const antwort = await holen(ADRESSE, {
    method: "POST",
    // Eine Umleitung führt zur Anmeldung, etwa eines vorgeschalteten Proxys; ihr zu folgen, machte aus dem POST ein GET
    redirect: "manual",
    headers: {
      "content-type": "application/pdf",
      "x-scan-id": id,
      "x-scan-konto": konto,
      "x-scan-name": encodeURIComponent(name),
      ...(pruefsumme ? { "x-scan-sha256": pruefsumme } : {}),
    },
    body: datei,
  }).catch(() => null);
  if (!antwort) return { art: "spaeter" };
  if (antwort.status === 401 || antwort.type === "opaqueredirect") return { art: "anmelden" };
  if (antwort.ok) {
    const json = (await antwort.json().catch(() => null)) as { id?: unknown; duplicate?: unknown } | null;
    return typeof json?.id === "string" ? { art: "angekommen", beleg: json.id, doppelt: json.duplicate === true } : { art: "spaeter" };
  }
  if ([400, 403, 409, 413, 422].includes(antwort.status)) {
    const grund = antwort.headers.get("content-type")?.startsWith("text/plain") ? (await antwort.text().catch(() => "")).trim() : "";
    return grund ? { art: "abgelehnt", grund: grund.slice(0, 300) } : { art: "spaeter" };
  }
  return { art: "spaeter" };
}

export interface Bilanz {
  angekommen: { scan: string; beleg: string }[];
  /** Was die Reihe angehalten hat; ohne Angabe ist sie durch */
  halt?: "netz" | "anmelden";
}

/** Nur ein Tab oder der Service Worker leert die Reihe; der nächste liest danach den neuen Stand */
async function allein<T>(tun: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request("openbuch-scanner-senden", tun) : tun();
}

/**
 * Schickt die Belege des Kontos der Reihe nach; ohne Konto (Service Worker) die aller Konten, der Server prüft, wem sie
 * gehören. Abgelehnte nur mit `auchAbgelehnte`: Von selbst ändert sich an ihnen nichts.
 */
export function leereReihe(
  reihe: Reihe,
  { konto, auchAbgelehnte = false }: { konto?: string; auchAbgelehnte?: boolean } = {},
  holen: typeof fetch = fetch,
): Promise<Bilanz> {
  return allein(async () => {
    const bilanz: Bilanz = { angekommen: [] };
    for (const wartender of await reihe.wartende()) {
      if ((konto && wartender.konto !== konto) || (wartender.fehler && !auchAbgelehnte)) continue;
      const datei = await reihe.datei(wartender.id);
      if (!datei) continue;
      const ergebnis = await sende(wartender, datei, holen);
      if (ergebnis.art === "angekommen") {
        await reihe.entferne(wartender.id);
        bilanz.angekommen.push({ scan: wartender.id, beleg: ergebnis.beleg });
      } else if (ergebnis.art === "abgelehnt") {
        await reihe.vermerke(wartender.id, ergebnis.grund);
      } else {
        return { ...bilanz, halt: ergebnis.art === "anmelden" ? "anmelden" : "netz" };
      }
    }
    return bilanz;
  });
}
