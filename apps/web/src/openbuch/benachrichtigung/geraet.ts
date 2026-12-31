import { firmenPfad } from "../firmen/pfad.ts";
import { browserspeicher } from "../speicher.ts";

/*
 * Mitteilungen im Browser: an- und abmelden beim Dienst des Browsers. Ohne Serverbezug, damit auch das Abmelden aus OpenBuch
 * sie abschalten kann. Mehrere Firmen teilen sich die eine Anmeldung des Browsers; ob es Mitteilungen gibt, gilt je Firma.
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

/** Wer an diesem Browser eingeschaltet hat, je Firma; nur bei ihm meldet er sich nach dem Anmelden von selbst wieder an */
const PERSON = "openbuch-mitteilungen";
const personHier = () => PERSON + firmenPfad();
export const merkePerson = (person: string) => browserspeicher.merke(personHier(), person);
const gemerkte = () => browserspeicher.namen().filter((name) => name === PERSON || name.startsWith(`${PERSON}/`));

function angaben(abo: PushSubscription) {
  const { endpoint, keys } = abo.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error("Der Browser nennt keine Adresse für Mitteilungen.");
  return { adresse: endpoint, p256dh: keys.p256dh.replace(/=+$/, ""), auth: keys.auth.replace(/=+$/, "") };
}

/** „frueher“: eingeschaltet, als es nur eine Firma gab; das gilt für die erste */
export type Wo = "hier" | "frueher" | "anderswo";

/** Das Abo dieses Browsers, wer es eingeschaltet hat und wo; null, wenn an diesem Browser niemand Mitteilungen will */
export async function gemerktesAbo() {
  const wo: Wo = browserspeicher.lies(personHier()) !== null ? "hier" : browserspeicher.lies(PERSON) !== null ? "frueher" : "anderswo";
  const fuer = browserspeicher.lies({ hier: personHier(), frueher: PERSON, anderswo: gemerkte()[0] ?? PERSON }[wo]);
  const abo = fuer === null ? null : await aktuellesAbo();
  return abo && fuer !== null ? { fuer, wo, abo: angaben(abo) } : null;
}

/** Aus der Zeit mit nur einer Firma: Ab jetzt steht es unter deren Adresse */
export function uebernimmFrueheres(person: string): void {
  browserspeicher.vergiss(PERSON);
  merkePerson(person);
}

/** Fragt nach der Erlaubnis und meldet den Browser an; null, wenn die Person ablehnt */
export async function meldeGeraetAn(schluessel: string) {
  if ((await Notification.requestPermission()) !== "granted") return null;
  const { pushManager } = await navigator.serviceWorker.ready;
  const melde = () => pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: schluessel });
  // Eine alte Anmeldung mit einem anderen Schlüssel, etwa vor einer Wiederherstellung, stünde der neuen im Weg
  const neu = async () => {
    await (await pushManager.getSubscription())?.unsubscribe();
    return melde();
  };
  // Nutzt sie schon eine andere Firma, bleibt sie; mit einem anderen Schlüssel lehnt der Browser das ab
  return angaben(await (gemerkte().length > 0 ? melde().catch(neu) : neu()));
}

const ZEITLIMIT_MS = 2000;

/** Nach dem Abmelden aus OpenBuch soll niemand mehr am selben Gerät mitlesen; länger als zwei Sekunden hält es nicht auf */
export async function meldeGeraetAb(): Promise<void> {
  for (const name of gemerkte()) browserspeicher.vergiss(name);
  const abmelden = aktuellesAbo()
    .then((abo) => abo?.unsubscribe())
    .catch(() => false);
  await Promise.race([abmelden, new Promise((fertig) => setTimeout(fertig, ZEITLIMIT_MS))]);
}

/** Nur in dieser Firma aus; der Browser meldet sich ab, wenn ihn keine andere mehr braucht */
export async function schalteHierAus(): Promise<void> {
  browserspeicher.vergiss(personHier());
  if (gemerkte().length === 0) await meldeGeraetAb();
}
