/*
 * Ablauf eines X.509-Zertifikats (RFC 5280). Zertifikate von TSE tragen Brainpool-Schlüssel, die die Kryptobibliothek von
 * Bun nicht lädt; für das Datum genügt ein Blick in die äußeren Felder.
 */

interface Feld {
  kennung: number;
  inhalt: Uint8Array;
}

function felder(bytes: Uint8Array): Feld[] {
  if (bytes.length < 2) return [];
  const [kennung = 0, erste = 0] = bytes;
  const stellen = erste & 0x80 ? erste & 0x7f : 0;
  const laenge = stellen === 0 ? erste : bytes.subarray(2, 2 + stellen).reduce((summe, byte) => summe * 256 + byte, 0);
  const anfang = 2 + stellen;
  if (stellen > 4 || anfang + laenge > bytes.length) throw new RangeError("Kein vollständiges DER");
  return [{ kennung, inhalt: bytes.subarray(anfang, anfang + laenge) }, ...felder(bytes.subarray(anfang + laenge))];
}

const UTC_TIME = 0x17;

function datum({ kennung, inhalt }: Feld): string | null {
  const text = Buffer.from(inhalt).toString("latin1");
  // UTCTime hat zwei Stellen für das Jahr: ab 50 ist es 19xx (RFC 5280, 4.1.2.5.1)
  const voll = kennung === UTC_TIME ? `${Number(text.slice(0, 2)) >= 50 ? "19" : "20"}${text}` : text;
  const [, jahr, monat, tag] = /^(\d{4})(\d\d)(\d\d)/.exec(voll) ?? [];
  return tag ? `${jahr}-${monat}-${tag}` : null;
}

/** Letzter Tag des Zertifikats, `JJJJ-MM-TT`; null, wenn es sich nicht lesen lässt. Nimmt PEM und Base64, von einer Kette das erste */
export function zertifikatBis(zertifikat: string): string | null {
  const [erstes = ""] = zertifikat.split("-----END CERTIFICATE-----");
  const bytes = Buffer.from(erstes.replace(/-----BEGIN CERTIFICATE-----/, "").replace(/\s+/g, ""), "base64");
  try {
    const [aussen] = felder(bytes);
    const [inhalt] = felder(aussen!.inhalt);
    const teile = felder(inhalt!.inhalt);
    // Die Version steht als [0] davor und fehlt bei alten Zertifikaten; dann folgen Nummer, Verfahren, Aussteller, Gültigkeit
    const gueltigkeit = teile[teile[0]?.kennung === 0xa0 ? 4 : 3];
    const [, bis] = felder(gueltigkeit!.inhalt);
    return datum(bis!);
  } catch {
    return null;
  }
}
