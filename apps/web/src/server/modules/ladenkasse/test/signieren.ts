import { createHash, randomBytes } from "node:crypto";
import type { TseSignatur } from "@haben/core";
import { kehrwert, type Kurve, KURVEN, mal } from "../signatur/kurven.ts";
import { gekuerzterHash, signierteDaten } from "../signatur/pruefen.ts";

/* Signiert wie eine echte TSE, mit einem Schlüssel, der nur für den Testlauf lebt. Nur für Tests: nichts läuft in konstanter Zeit */

const zufall = (n: bigint): bigint => (BigInt(`0x${randomBytes(64).toString("hex")}`) % (n - 1n)) + 1n;
const hex = (wert: bigint, bytes: number) => wert.toString(16).padStart(bytes * 2, "0");

export interface Testschluessel {
  kurve: Kurve;
  geheim: bigint;
  /** Unkomprimierter Punkt, Base64 */
  oeffentlich: string;
  algorithmus: string;
}

export function testschluessel(name = "brainpoolP384r1", algorithmus = "ecdsa-plain-SHA384"): Testschluessel {
  const kurve = KURVEN.find((k) => k.name === name)!;
  const geheim = zufall(kurve.n);
  const [x, y] = mal(kurve, kurve.g, geheim)!;
  return { kurve, geheim, oeffentlich: Buffer.from(`04${hex(x, kurve.bytes)}${hex(y, kurve.bytes)}`, "hex").toString("base64"), algorithmus };
}

function unterschreibe({ kurve, geheim }: Testschluessel, daten: Uint8Array, hash: string): { r: bigint; s: bigint } {
  const e = gekuerzterHash(daten, hash, kurve);
  const k = zufall(kurve.n);
  const r = mal(kurve, kurve.g, k)![0] % kurve.n;
  return { r, s: (kehrwert(k, kurve.n) * (e + r * geheim)) % kurve.n };
}

export function signiere(schluessel: Testschluessel, angaben: Omit<TseSignatur, "signatur">, vorgangsart?: string): string {
  const daten = signierteDaten({ ...angaben, signatur: "" }, vorgangsart)!;
  const { r, s } = unterschreibe(schluessel, daten, schluessel.algorithmus.slice(-6).toLowerCase());
  return Buffer.from(hex(r, schluessel.kurve.bytes) + hex(s, schluessel.kurve.bytes), "hex").toString("base64");
}

const der = (kennung: number, ...teile: Uint8Array[]): Buffer => {
  const inhalt = Buffer.concat(teile);
  const n = inhalt.length;
  const laenge = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([kennung, ...laenge]), inhalt]);
};
const ganzzahl = (wert: bigint) => der(0x02, Buffer.from(`00${hex(wert, 48)}`, "hex"));
const name = (text: string) => der(0x30, der(0x31, der(0x30, der(0x06, Buffer.from("550403", "hex")), der(0x0c, Buffer.from(text, "utf8")))));
const ECDSA_SHA384 = der(0x30, der(0x06, Buffer.from("2a8648ce3d040303", "hex")));

/** Ein Aussteller, den es nur im Test gibt: Ihn kennt `tse/aussteller.ts` nicht, also verkauft keine TSE mit seinem Zertifikat echt */
export interface Testaussteller {
  name: string;
  schluessel: Testschluessel;
}
export const testaussteller = (bezeichnung = "Test-CA"): Testaussteller => ({ name: bezeichnung, schluessel: testschluessel() });

/** X.509-Zertifikat zu einem öffentlichen Schlüssel, unterschrieben vom Aussteller; `bis` als `JJJJMMTT`. Base64 */
export function testzertifikat(oeffentlich: string, { name: ca, schluessel }: Testaussteller, { bis = "20311231", inhaber = "Test-TSE" } = {}): string {
  const zeit = (text: string) => der(0x18, Buffer.from(`${text}120000Z`, "latin1"));
  const nummer = der(0x02, createHash("sha256").update(`${oeffentlich}${bis}`).digest().subarray(0, 8));
  const spki = der(0x30, der(0x30, der(0x06, Buffer.from("2a8648ce3d0201", "hex"))), der(0x03, Buffer.from([0]), Buffer.from(oeffentlich, "base64")));
  const inhalt = der(0x30, der(0xa0, der(0x02, Buffer.from([2]))), nummer, ECDSA_SHA384, name(ca), der(0x30, zeit("20260101"), zeit(bis)), name(inhaber), spki);
  const { r, s } = unterschreibe(schluessel, inhalt, "sha384");
  return der(0x30, inhalt, ECDSA_SHA384, der(0x03, Buffer.from([0]), der(0x30, ganzzahl(r), ganzzahl(s)))).toString("base64");
}

/** Zertifikat des Ausstellers selbst */
export const ausstellerZertifikat = (ca: Testaussteller): string => testzertifikat(ca.schluessel.oeffentlich, ca, { inhaber: ca.name });
