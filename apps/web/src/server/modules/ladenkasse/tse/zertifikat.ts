/*
 * X.509-Zertifikate einer TSE lesen (RFC 5280). Sie tragen Brainpool-Schlüssel, die die Kryptobibliothek von Bun nicht
 * lädt; OpenBuch liest deshalb selbst, was es braucht: Gültigkeit, Schlüssel, Aussteller und dessen Unterschrift.
 */

interface Feld {
  kennung: number;
  inhalt: Uint8Array;
  /** Mit Kennung und Länge, wie es im Zertifikat steht */
  roh: Uint8Array;
}

function felder(bytes: Uint8Array): Feld[] {
  if (bytes.length < 2) return [];
  const [kennung = 0, erste = 0] = bytes;
  const stellen = erste & 0x80 ? erste & 0x7f : 0;
  const laenge = stellen === 0 ? erste : bytes.subarray(2, 2 + stellen).reduce((summe, byte) => summe * 256 + byte, 0);
  const anfang = 2 + stellen;
  if (stellen > 4 || anfang + laenge > bytes.length) throw new RangeError("Kein vollständiges DER");
  const ende = anfang + laenge;
  return [{ kennung, inhalt: bytes.subarray(anfang, ende), roh: bytes.subarray(0, ende) }, ...felder(bytes.subarray(ende))];
}

const UTC_TIME = 0x17;

function datum({ kennung, inhalt }: Feld): string | null {
  const text = Buffer.from(inhalt).toString("latin1");
  // UTCTime hat zwei Stellen für das Jahr: ab 50 ist es 19xx (RFC 5280, 4.1.2.5.1)
  const voll = kennung === UTC_TIME ? `${Number(text.slice(0, 2)) >= 50 ? "19" : "20"}${text}` : text;
  const [, jahr, monat, tag] = /^(\d{4})(\d\d)(\d\d)/.exec(voll) ?? [];
  return tag ? `${jahr}-${monat}-${tag}` : null;
}

export interface Zertifikat {
  /** Letzter Tag, `JJJJ-MM-TT` */
  bis: string | null;
  /** Öffentlicher Schlüssel als unkomprimierter Punkt */
  schluessel: Buffer;
  aussteller: Buffer;
  inhaber: Buffer;
  /** Was der Aussteller unterschrieben hat, womit und die Unterschrift */
  unterschrieben: Buffer;
  verfahren: string;
  signatur: Buffer;
}

function lies(bytes: Buffer): Zertifikat | null {
  try {
    const [aussen] = felder(bytes);
    const [inhalt, verfahren, signatur] = felder(aussen!.inhalt);
    const alle = felder(inhalt!.inhalt);
    // Die Version steht als [0] davor und fehlt bei alten Zertifikaten
    const [, , aussteller, gueltigkeit, inhaber, schluessel] = alle[0]?.kennung === 0xa0 ? alle.slice(1) : alle;
    const [, bis] = felder(gueltigkeit!.inhalt);
    // BIT STRING: Das erste Byte zählt ungenutzte Bits, hier immer null
    const bits = (feld: Feld | undefined) => Buffer.from(feld!.inhalt.subarray(1));
    return {
      bis: datum(bis!),
      schluessel: bits(felder(schluessel!.inhalt)[1]),
      aussteller: Buffer.from(aussteller!.roh),
      inhaber: Buffer.from(inhaber!.roh),
      unterschrieben: Buffer.from(inhalt!.roh),
      verfahren: Buffer.from(felder(verfahren!.inhalt)[0]!.inhalt).toString("hex"),
      signatur: bits(signatur),
    };
  } catch {
    return null;
  }
}

/** Liest PEM und Base64, auch mehrere Zertifikate hintereinander */
export const liesZertifikate = (text: string): Zertifikat[] =>
  text
    .split("-----END CERTIFICATE-----")
    .map((stueck) => lies(Buffer.from(stueck.replace(/-----BEGIN CERTIFICATE-----/, "").replace(/\s+/g, ""), "base64")))
    .filter((zertifikat) => zertifikat !== null);

/** Letzter Tag des ersten Zertifikats; null, wenn es sich nicht lesen lässt */
export const zertifikatBis = (text: string): string | null => liesZertifikate(text)[0]?.bis ?? null;

/** Zertifikat zu genau diesem Schlüssel (Base64) */
export const zertifikatZu = (text: string, schluessel: string): Zertifikat | undefined =>
  liesZertifikate(text).find((z) => z.schluessel.equals(Buffer.from(schluessel, "base64")));
