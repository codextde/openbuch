import { createHash, randomBytes } from "node:crypto";
import type { TseSignatur } from "@haben/core";
import { kehrwert, type Kurve, KURVEN, mal } from "./kurven.ts";
import { gekuerzterHash, signierteDaten } from "./pruefen.ts";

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

export function signiere({ kurve, geheim, algorithmus }: Testschluessel, angaben: Omit<TseSignatur, "signatur">): string {
  const daten = signierteDaten({ ...angaben, signatur: "" })!;
  const e = gekuerzterHash(daten, algorithmus.slice(-6).toLowerCase(), kurve);
  const k = zufall(kurve.n);
  const r = mal(kurve, kurve.g, k)![0] % kurve.n;
  const s = (kehrwert(k, kurve.n) * (e + r * geheim)) % kurve.n;
  return Buffer.from(hex(r, kurve.bytes) + hex(s, kurve.bytes), "hex").toString("base64");
}

const der = (kennung: number, inhalt: Uint8Array): Buffer => {
  const n = inhalt.length;
  const laenge = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([kennung, ...laenge]), inhalt]);
};

/** So viel von einem X.509-Zertifikat, dass sein Ablauf lesbar ist; `bis` als `JJJJMMTT` */
export function testzertifikat(bis: string): string {
  const zeit = (text: string) => der(0x18, Buffer.from(`${text}120000Z`, "latin1"));
  const leer = der(0x30, Buffer.alloc(0));
  const nummer = der(0x02, createHash("sha256").update(bis).digest().subarray(0, 8));
  const inhalt = der(
    0x30,
    Buffer.concat([der(0xa0, der(0x02, Buffer.from([2]))), nummer, leer, leer, der(0x30, Buffer.concat([zeit("20260101"), zeit(bis)])), leer]),
  );
  return der(0x30, Buffer.concat([inhalt, leer])).toString("base64");
}
