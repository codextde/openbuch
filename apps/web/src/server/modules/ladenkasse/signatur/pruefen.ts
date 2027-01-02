import { createHash } from "node:crypto";
import { TSE_VORGANGSART, type TseSignatur } from "@haben/core";
import { aufKurve, ecdsaGueltig, type Kurve, KURVEN, type Punkt } from "./kurven.ts";

/*
 * Prüft die Signatur einer TSE wie eine Prüf-App des Finanzamts: aus den Angaben des Belegs den signierten Datensatz
 * nach BSI TR-03151 zusammensetzen und mit dem öffentlichen Schlüssel der TSE vergleichen. Die Startzeit steht nicht im
 * signierten Datensatz.
 */

/** Verfahren → Hash und Kennung (BSI TR-03111, ecdsa-plain-signatures) */
const VERFAHREN: Record<string, { hash: string; oid: string }> = {
  "ecdsa-plain-SHA224": { hash: "sha224", oid: "0.4.0.127.0.7.1.1.4.1.2" },
  "ecdsa-plain-SHA256": { hash: "sha256", oid: "0.4.0.127.0.7.1.1.4.1.3" },
  "ecdsa-plain-SHA384": { hash: "sha384", oid: "0.4.0.127.0.7.1.1.4.1.4" },
  "ecdsa-plain-SHA512": { hash: "sha512", oid: "0.4.0.127.0.7.1.1.4.1.5" },
};

/** „nicht_pruefbar“: Verfahren, Zeitformat oder Kurve, die OpenBuch nicht kennt; sagt nichts über den Beleg */
export type Pruefergebnis = "gueltig" | "ungueltig" | "nicht_pruefbar";

function laenge(n: number): Buffer {
  if (n < 128) return Buffer.from([n]);
  const bytes = Buffer.from(n.toString(16).padStart(n > 0xff ? 4 : 2, "0"), "hex");
  return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
}

const der = (kennung: number, inhalt: Uint8Array) => Buffer.concat([Buffer.from([kennung]), laenge(inhalt.length), inhalt]);

/** Positive Ganzzahl; ein gesetztes oberstes Bit bekommt eine Null davor, sonst wäre sie negativ */
function ganzzahl(wert: number): Buffer {
  const hex = wert.toString(16);
  const bytes = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex");
  return der(0x02, (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);
}

function oid(text: string): Buffer {
  const [erste = 0, zweite = 0, ...rest] = text.split(".").map(Number);
  const basis128 = (n: number): number[] => (n < 128 ? [n] : [...basis128(Math.floor(n / 128)).map((teil) => teil | 0x80), n % 128]);
  return der(0x06, Buffer.from([erste * 40 + zweite, ...rest.flatMap(basis128)]));
}

const DATENSATZ_OID = oid("0.4.0.127.0.7.3.7.1.1");

/** Die signierten Bytes zum Ende eines Vorgangs, ohne äußere SEQUENCE */
export function signierteDaten(s: TseSignatur, vorgangsart: string = TSE_VORGANGSART): Buffer | null {
  const verfahren = VERFAHREN[s.algorithmus];
  if (!verfahren || s.zeitformat !== "unixTime") return null;
  const text = (feld: number, wert: string) => der(0x80 | feld, Buffer.from(wert, "utf8"));
  return Buffer.concat([
    ganzzahl(2),
    DATENSATZ_OID,
    text(0, "FinishTransaction"),
    text(1, s.kasse),
    text(2, s.vorgangsdaten),
    text(3, vorgangsart),
    der(0x85, ganzzahl(s.transaktion).subarray(2)),
    der(0x04, createHash("sha256").update(Buffer.from(s.schluessel, "base64")).digest()),
    der(0x30, oid(verfahren.oid)),
    ganzzahl(s.zaehler),
    ganzzahl(Math.floor(Date.parse(s.ende) / 1000)),
  ]);
}

const alsZahl = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);

/** Öffentlicher Schlüssel als unkomprimierter Punkt (04 ‖ x ‖ y) und die Kurve, auf der er liegt */
function schluesselPunkt(bytes: Uint8Array): { kurve: Kurve; punkt: Punkt } | null {
  if (bytes[0] !== 4 || bytes.length % 2 === 0) return null;
  const breite = (bytes.length - 1) / 2;
  const punkt: Punkt = [alsZahl(bytes.subarray(1, 1 + breite)), alsZahl(bytes.subarray(1 + breite))];
  const kurve = KURVEN.find((k) => k.bytes === breite && aufKurve(k, punkt));
  return kurve ? { kurve, punkt } : null;
}

/** r und s: nach TR-03111 hintereinander, manche Anbieter liefern sie in DER */
function teile(signatur: Uint8Array, breite: number): [bigint, bigint] | null {
  if (signatur.length === 2 * breite) return [alsZahl(signatur.subarray(0, breite)), alsZahl(signatur.subarray(breite))];
  const kopf = signatur[1] === 0x81 ? 3 : 2;
  const r = signatur[kopf + 1] ?? 0;
  const s = signatur[kopf + 3 + r] ?? 0;
  const passt = signatur[0] === 0x30 && signatur[kopf] === 2 && signatur[kopf + 2 + r] === 2 && signatur.length === kopf + 4 + r + s;
  return passt ? [alsZahl(signatur.subarray(kopf + 2, kopf + 2 + r)), alsZahl(signatur.subarray(kopf + 4 + r))] : null;
}

/** Der Hash, auf die Länge der Gruppenordnung gekürzt */
export function gekuerzterHash(daten: Uint8Array, hash: string, { n }: Kurve): bigint {
  const roh = createHash(hash).update(daten).digest();
  const bits = n.toString(2).length;
  return alsZahl(roh) >> BigInt(Math.max(0, roh.length * 8 - bits));
}

/** Ob die Unterschrift zu Schlüssel und Daten passt; null, wenn OpenBuch die Kurve nicht kennt */
export function ecdsaPasst(schluessel: Uint8Array, daten: Uint8Array, hash: string, signatur: Uint8Array): boolean | null {
  const gelesen = schluesselPunkt(schluessel);
  if (!gelesen) return null;
  const rs = teile(signatur, gelesen.kurve.bytes);
  return rs !== null && ecdsaGueltig(gelesen.kurve, gelesen.punkt, gekuerzterHash(daten, hash, gelesen.kurve), ...rs);
}

export function pruefeSignatur(s: TseSignatur, vorgangsart?: string): Pruefergebnis {
  const daten = signierteDaten(s, vorgangsart);
  const passt = daten && ecdsaPasst(Buffer.from(s.schluessel, "base64"), daten, VERFAHREN[s.algorithmus]!.hash, Buffer.from(s.signatur, "base64"));
  if (passt === null) return "nicht_pruefbar";
  return passt ? "gueltig" : "ungueltig";
}

/** Seriennummer einer TSE: SHA-256 über ihren öffentlichen Schlüssel, 64 Zeichen (BSI TR-03153) */
export const tseSeriennummer = (schluessel: string): string => createHash("sha256").update(Buffer.from(schluessel, "base64")).digest("hex");
