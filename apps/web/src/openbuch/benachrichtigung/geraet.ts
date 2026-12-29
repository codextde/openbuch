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

/** Fragt nach der Erlaubnis und meldet den Browser an; null, wenn die Person ablehnt */
export async function meldeGeraetAn(schluessel: string) {
  if ((await Notification.requestPermission()) !== "granted") return null;
  const { pushManager } = await navigator.serviceWorker.ready;
  // Eine alte Anmeldung mit einem anderen Schlüssel, etwa vor einer Wiederherstellung, stünde der neuen im Weg
  await (await pushManager.getSubscription())?.unsubscribe();
  const abo = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: schluessel });
  const { endpoint, keys } = abo.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Der Browser nennt keine Adresse für Mitteilungen.");
  return { adresse: endpoint, p256dh: keys.p256dh.replace(/=+$/, ""), auth: keys.auth.replace(/=+$/, "") };
}

const ZEITLIMIT_MS = 2000;

/** Nach dem Abmelden aus OpenBuch soll niemand mehr am selben Gerät mitlesen; länger als zwei Sekunden hält es nicht auf */
export async function meldeGeraetAb(): Promise<void> {
  const abmelden = aktuellesAbo()
    .then((abo) => abo?.unsubscribe())
    .catch(() => false);
  await Promise.race([abmelden, new Promise((fertig) => setTimeout(fertig, ZEITLIMIT_MS))]);
}
