/*
 * Mitteilungen im Browser: an- und abmelden beim Dienst des Browsers. Ohne Serverbezug, damit auch das Abmelden aus OpenBuch
 * sie abschalten kann.
 */

export const kannMitteilungen = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** iPhone und iPad: Mitteilungen bekommt nur, was auf dem Home-Bildschirm liegt */
export const istAppleMobil = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export async function aktuellesAbo(): Promise<PushSubscription | null> {
  if (!kannMitteilungen()) return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}

export async function hashVon(adresse: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(adresse));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Wer an diesem Browser eingeschaltet hat; nur bei ihm meldet er sich nach dem Anmelden von selbst wieder an */
const PERSON = "openbuch-mitteilungen";
export const merkePerson = (person: string) => localStorage.setItem(PERSON, person);

function angaben(abo: PushSubscription) {
  const { endpoint, keys } = abo.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Der Browser nennt keine Adresse für Mitteilungen.");
  return { adresse: endpoint, p256dh: keys.p256dh.replace(/=+$/, ""), auth: keys.auth.replace(/=+$/, "") };
}

/** Das Abo dieses Browsers und wer es eingeschaltet hat; null, wenn hier niemand Mitteilungen will */
export async function gemerktesAbo() {
  const fuer = localStorage.getItem(PERSON);
  const abo = fuer === null ? null : await aktuellesAbo();
  return abo && fuer !== null ? { fuer, abo: angaben(abo) } : null;
}

/** Fragt nach der Erlaubnis und meldet den Browser an; null, wenn die Person ablehnt */
export async function meldeGeraetAn(schluessel: string) {
  if ((await Notification.requestPermission()) !== "granted") return null;
  const { pushManager } = await navigator.serviceWorker.ready;
  // Eine alte Anmeldung mit einem anderen Schlüssel, etwa vor einer Wiederherstellung, stünde der neuen im Weg
  await (await pushManager.getSubscription())?.unsubscribe();
  return angaben(await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: schluessel }));
}

const ZEITLIMIT_MS = 2000;

/** Nach dem Abmelden aus OpenBuch soll niemand mehr am selben Gerät mitlesen; länger als zwei Sekunden hält es nicht auf */
export async function meldeGeraetAb(): Promise<void> {
  localStorage.removeItem(PERSON);
  const abmelden = aktuellesAbo()
    .then((abo) => abo?.unsubscribe())
    .catch(() => false);
  await Promise.race([abmelden, new Promise((fertig) => setTimeout(fertig, ZEITLIMIT_MS))]);
}
