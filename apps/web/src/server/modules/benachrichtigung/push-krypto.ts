import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

/*
 * Web Push ohne Bibliothek: die Nachricht verschlüsselt für den Browser (RFC 8291, aes128gcm nach RFC 8188) und der Nachweis,
 * dass sie von dieser Instanz kommt (VAPID, RFC 8292). Der Dienst des Browsers sieht nur Chiffrat.
 */

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const vonB64 = (text: string) => Buffer.from(text, "base64url");
const KURVE = "prime256v1";

export interface Schluesselpaar {
  /** Unkomprimierter Punkt, wie ihn der Browser als applicationServerKey bekommt */
  oeffentlich: string;
  privat: string;
}

export function neuesSchluesselpaar(): Schluesselpaar {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: KURVE });
  const { x, y, d } = privateKey.export({ format: "jwk" });
  return { oeffentlich: b64(Buffer.concat([Buffer.from([4]), vonB64(x!), vonB64(y!)])), privat: d! };
}

/** Schlüssel des Geräts aus PushSubscription.toJSON() */
export interface GeraeteSchluessel {
  p256dh: string;
  auth: string;
}

/** Ob ein Schlüssel ein Punkt auf der Kurve ist, wie ihn jeder Browser nennt; mit jedem anderen scheitert das Verschlüsseln */
export function istPunkt(p256dh: string): boolean {
  const punkt = vonB64(p256dh);
  if (punkt.length !== 65) return false;
  const probe = createECDH(KURVE);
  probe.generateKeys();
  try {
    probe.computeSecret(punkt);
    return true;
  } catch {
    return false;
  }
}

const hkdf = (schluessel: Uint8Array, salz: Uint8Array, info: Uint8Array | string, laenge: number) =>
  Buffer.from(hkdfSync("sha256", schluessel, salz, info, laenge));

/** Größe des einen Blocks (RFC 8188); mehr als 4096 Bytes muss kein Dienst annehmen */
const BLOCK = 4096;

/** Der Körper der Anfrage. `salz` und `sender` gibt nur der Test vor */
export function verschluessele(text: string, { p256dh, auth }: GeraeteSchluessel, salz: Uint8Array = randomBytes(16), sender?: string): Buffer {
  const geraet = vonB64(p256dh);
  const ecdh = createECDH(KURVE);
  if (sender) ecdh.setPrivateKey(vonB64(sender));
  else ecdh.generateKeys();
  const eigen = ecdh.getPublicKey();
  const material = hkdf(ecdh.computeSecret(geraet), vonB64(auth), Buffer.concat([Buffer.from("WebPush: info\0"), geraet, eigen]), 32);
  const cipher = createCipheriv(
    "aes-128-gcm",
    hkdf(material, salz, "Content-Encoding: aes128gcm\0", 16),
    hkdf(material, salz, "Content-Encoding: nonce\0", 12),
  );
  // 0x02 beendet den letzten Block
  const chiffrat = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const kopf = Buffer.alloc(5);
  kopf.writeUInt32BE(BLOCK, 0);
  kopf.writeUInt8(eigen.length, 4);
  return Buffer.concat([salz, kopf, eigen, chiffrat]);
}

/** Kopfzeile Authorization: ein signiertes Token für genau diesen Dienst, zwölf Stunden gültig */
export function ausweis(adresse: string, { oeffentlich, privat }: Schluesselpaar, instanz: string, jetzt = new Date()): string {
  const punkt = vonB64(oeffentlich);
  const key = createPrivateKey({
    format: "jwk",
    key: { kty: "EC", crv: "P-256", x: b64(punkt.subarray(1, 33)), y: b64(punkt.subarray(33)), d: privat },
  });
  const teil = (inhalt: object) => b64(Buffer.from(JSON.stringify(inhalt)));
  const rumpf = `${teil({ typ: "JWT", alg: "ES256" })}.${teil({ aud: new URL(adresse).origin, exp: Math.floor(jetzt.getTime() / 1000) + 12 * 3600, sub: instanz })}`;
  return `vapid t=${rumpf}.${b64(sign("sha256", Buffer.from(rumpf), { key, dsaEncoding: "ieee-p1363" }))}, k=${oeffentlich}`;
}
