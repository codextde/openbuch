/*
 * „Ohne Netz scannen“ je Gerät: aus, bis jemand es einschaltet. Die Wahl steht im Browser, weil sie das Gerät betrifft und
 * auch ohne Netz gelten muss. Gemerkt ist das Konto, dem die Scans gehören, und die Farbe und der Modus, die der Betreiber
 * vorgibt; sonst setzt sie der Server.
 */

const SCHLUESSEL = "openbuch-scanner";
const AUTOMATIK = "openbuch-scanner-automatik";

export interface OhneNetz {
  konto: string;
  basis?: string;
  vorgabe?: string;
}

function gespeichert(): OhneNetz | null {
  try {
    const wert: unknown = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? "null");
    return wert && typeof wert === "object" && "konto" in wert && typeof wert.konto === "string" ? (wert as OhneNetz) : null;
  } catch {
    return null;
  }
}

export const ohneNetz = gespeichert;

/** Adresse des Service Workers: Nur mit dem Zusatz hält er die Scanner-Seite vor und beantwortet Seitenaufrufe ohne Netz */
export const workerAdresse = () => (ohneNetz() ? "/sw.js?scanner=1" : "/sw.js");

/** Ob dieser Browser Scans aufbewahren kann; ohne HTTPS fehlen Verschlüsselung und Service Worker */
export const kannAufbewahren = () => typeof indexedDB !== "undefined" && Boolean(globalThis.crypto?.subtle) && "serviceWorker" in navigator;

const GEDULD_MS = 20_000;

/** Wartet, bis der gewünschte Service Worker läuft und die Seite des Scanners geladen hat; erst dann stimmt „auch ohne Netz“ */
async function bereit(anmeldung: ServiceWorkerRegistration): Promise<void> {
  const ziel = new URL(workerAdresse(), location.href).href;
  const ende = performance.now() + GEDULD_MS;
  while (anmeldung.active?.scriptURL !== ziel || anmeldung.active.state !== "activated") {
    if (performance.now() > ende) throw new Error("Die Seite für unterwegs ließ sich nicht laden. Versuch es noch einmal.");
    await new Promise((weiter) => setTimeout(weiter, 50));
  }
}

export async function schalteOhneNetz(konto: string | null): Promise<void> {
  if (konto) {
    const { basis, vorgabe } = document.documentElement.dataset;
    localStorage.setItem(SCHLUESSEL, JSON.stringify({ konto, basis, vorgabe } satisfies OhneNetz));
    // Bittet den Browser, diesen Speicher bei Platzmangel nicht von selbst zu leeren
    await navigator.storage?.persist?.().catch(() => false);
  } else {
    localStorage.removeItem(SCHLUESSEL);
  }
  await bereit(await navigator.serviceWorker.register(workerAdresse()));
}

export function automatik(): boolean {
  try {
    return localStorage.getItem(AUTOMATIK) !== "aus";
  } catch {
    return true;
  }
}

export function merkeAutomatik(an: boolean): void {
  try {
    if (an) localStorage.removeItem(AUTOMATIK);
    else localStorage.setItem(AUTOMATIK, "aus");
  } catch {
    // Speicher gesperrt: Die Wahl gilt bis zum Neuladen
  }
}
