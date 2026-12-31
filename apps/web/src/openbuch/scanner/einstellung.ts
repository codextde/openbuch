/*
 * „Ohne Netz scannen“ je Gerät: aus, bis jemand es einschaltet. Die Wahl steht im Browser, weil sie das Gerät betrifft und
 * auch ohne Netz gelten muss. Gemerkt ist, wem die Scans gehören, je Zugang und Firma ein Eintrag, und die Farbe und der
 * Modus, die der Betreiber vorgibt; sonst setzt sie der Server.
 */

const SCHLUESSEL = "openbuch-scanner";
const AUTOMATIK = "openbuch-scanner-automatik";

/** Firma, für die ein Beleg aufgenommen wird. Die Nummer bleibt immer dieselbe; `pfad` ist der Anfang ihrer Adressen („/f/muster“, bei nur einer leer) */
export interface ScanFirma {
  nr: number;
  pfad: string;
  name: string;
}

/** Wem ein Scan gehört: Nur mit diesem Zugang und nur in diese Firma wird er hochgeladen */
export interface Besitzer {
  konto: string;
  firma: ScanFirma;
}

export const gehoert = (scan: Besitzer, { konto, firma }: Besitzer): boolean => scan.konto === konto && scan.firma.nr === firma.nr;

export interface OhneNetz extends Besitzer {
  basis?: string;
  vorgabe?: string;
}

/** Wer an diesem Gerät ohne Netz scannt; der zuletzt benutzte Zugang steht vorn */
export function ohneNetz(): OhneNetz[] {
  try {
    const wert: unknown = JSON.parse(localStorage.getItem(SCHLUESSEL) ?? "[]");
    return Array.isArray(wert) ? (wert as OhneNetz[]) : [];
  } catch {
    return [];
  }
}

export const istAn = (wer: Besitzer): boolean => ohneNetz().some((eintrag) => gehoert(eintrag, wer));

function merke(wer: Besitzer): void {
  const { basis, vorgabe } = document.documentElement.dataset;
  const eintrag: OhneNetz = { konto: wer.konto, firma: wer.firma, ...(basis && { basis }), ...(vorgabe && { vorgabe }) };
  localStorage.setItem(SCHLUESSEL, JSON.stringify([eintrag, ...ohneNetz().filter((alt) => !gehoert(alt, wer))]));
}

/** Bei jedem Öffnen der App: Name, Adresse der Firma und Farbe können sich geändert haben, etwa mit der zweiten Firma */
export function frischeAuf(wer: Besitzer): void {
  if (!istAn(wer)) return;
  try {
    merke(wer);
  } catch {
    // Speicher voll: Der frühere Eintrag bleibt und gilt weiter
  }
}

/** Adresse des Service Workers: Nur mit dem Zusatz hält er die Scanner-Seite vor und beantwortet Seitenaufrufe ohne Netz */
export const workerAdresse = () => (ohneNetz().length > 0 ? "/sw.js?scanner=1" : "/sw.js");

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

export async function schalteOhneNetz(wer: Besitzer, an: boolean): Promise<void> {
  if (an) {
    merke(wer);
    // Bittet den Browser, diesen Speicher bei Platzmangel nicht von selbst zu leeren
    await navigator.storage?.persist?.().catch(() => false);
  } else {
    const andere = ohneNetz().filter((eintrag) => !gehoert(eintrag, wer));
    if (andere.length > 0) localStorage.setItem(SCHLUESSEL, JSON.stringify(andere));
    else localStorage.removeItem(SCHLUESSEL);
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
