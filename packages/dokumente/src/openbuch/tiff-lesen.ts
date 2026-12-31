/* Aufbau einer TIFF-Datei (TIFF 6.0): Kennung, Verzeichnisse je Seite und die Datenstücke eines Bildes, je Streifen oder Kachel eines */

/** Verständlicher Grund, warum sich eine TIFF-Datei nicht umwandeln lässt */
export class TiffFehler extends Error {}

/** Auch BigTIFF (Version 43), damit der Grund der Ablehnung stimmt */
export const istTiff = (b: Uint8Array): boolean =>
  (b[0] === 0x49 && b[1] === 0x49 && (b[2] === 42 || b[2] === 43) && b[3] === 0) ||
  (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && (b[3] === 42 || b[3] === 43));

export const TAG = {
  unterart: 254,
  breite: 256,
  hoehe: 257,
  bits: 258,
  kompression: 259,
  farbe: 262,
  bitfolge: 266,
  streifen: 273,
  lage: 274,
  kanaele: 277,
  zeilenJeStreifen: 278,
  streifenLaenge: 279,
  aufloesungX: 282,
  aufloesungY: 283,
  ebenen: 284,
  fax3: 292,
  einheit: 296,
  praediktor: 317,
  palette: 320,
  kachelBreite: 322,
  kachelHoehe: 323,
  kacheln: 324,
  kachelLaenge: 325,
  zusatzkanaele: 338,
  zahlenart: 339,
  jpegTabellen: 347,
} as const;

/** Alles andere, etwa Farbprofil und Kamera-Angaben, braucht die Umwandlung nicht */
const GELESEN: ReadonlySet<number> = new Set(Object.values(TAG));

const SEITEN_HOECHSTENS = 200;
/**
 * Werte aller Seiten zusammen. 200 Seiten A4 mit 300 dpi und einem Streifen je Bildzeile haben 1,4 Millionen; darüber zeigen viele
 * Einträge auf dieselben Bytes, damit eine kleine Datei lange rechnen lässt
 */
const WERTE_HOECHSTENS = 4_000_000;
const KAPUTT = "Die TIFF-Datei ist beschädigt.";
export const ZU_GROSS = "Die TIFF-Datei ist zu groß zum Umwandeln. Speichere sie als PDF und lade es hoch.";
/** Bytes je Wert der Feldtypen, die hier vorkommen: BYTE, SHORT, LONG, RATIONAL, UNDEFINED */
const GROESSE: Record<number, number> = { 1: 1, 3: 2, 4: 4, 5: 8, 7: 1 };

export class Verzeichnis {
  #werte = new Map<number, number[]>();
  constructor(werte: Map<number, number[]>) {
    this.#werte = werte;
  }
  liste = (tag: number): number[] => this.#werte.get(tag) ?? [];
  zahl = (tag: number, sonst: number): number => this.#werte.get(tag)?.[0] ?? sonst;
}

function leseVerzeichnis(sicht: DataView, le: boolean, stelle: number, rest: { werte: number }): { verzeichnis: Verzeichnis; naechstes: number } {
  const anzahl = sicht.getUint16(stelle, le);
  const werte = new Map<number, number[]>();
  const tags = new Set<number>();
  // let: je Eintrag zwölf Bytes; `continue` überspringt unbekannte Typen
  for (let i = 0; i < anzahl; i++) {
    const eintrag = stelle + 2 + i * 12;
    const [tag, typ, zahl] = [sicht.getUint16(eintrag, le), sicht.getUint16(eintrag + 2, le), sicht.getUint32(eintrag + 4, le)];
    // Jedes Feld steht höchstens einmal im Verzeichnis (TIFF 6.0, Abschnitt 2)
    if (tags.has(tag)) throw new TiffFehler(KAPUTT);
    tags.add(tag);
    const groesse = GROESSE[typ];
    if (!groesse || !GELESEN.has(tag)) continue;
    const ab = groesse * zahl <= 4 ? eintrag + 8 : sicht.getUint32(eintrag + 8, le);
    // Mehr Werte, als die Datei Platz hat, gibt es nur in einer kaputten
    if (ab + groesse * zahl > sicht.byteLength) throw new TiffFehler(KAPUTT);
    rest.werte -= zahl;
    if (rest.werte < 0) throw new TiffFehler(ZU_GROSS);
    const lies = (stelleWert: number): number => {
      if (typ === 3) return sicht.getUint16(stelleWert, le);
      if (typ === 4) return sicht.getUint32(stelleWert, le);
      if (typ === 5) return sicht.getUint32(stelleWert, le) / (sicht.getUint32(stelleWert + 4, le) || 1);
      return sicht.getUint8(stelleWert);
    };
    werte.set(
      tag,
      Array.from({ length: zahl }, (_, n) => lies(ab + n * groesse)),
    );
  }
  return { verzeichnis: new Verzeichnis(werte), naechstes: sicht.getUint32(stelle + 2 + anzahl * 12, le) };
}

/** Alle Seiten der Datei, ohne die kleinen Vorschaubilder mancher Programme */
export function tiffSeiten(bytes: Uint8Array): { seiten: Verzeichnis[]; le: boolean } {
  const sicht = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const le = bytes[0] === 0x49;
  try {
    if (sicht.getUint16(2, le) === 43) throw new TiffFehler("Dieses TIFF ist im Format BigTIFF. Speichere es als PDF und lade es noch einmal hoch.");
    const seiten: Verzeichnis[] = [];
    const besucht = new Set<number>();
    const rest = { werte: WERTE_HOECHSTENS };
    // let: folgt der Kette der Verzeichnisse
    let stelle = sicht.getUint32(4, le);
    while (stelle !== 0) {
      if (besucht.has(stelle)) throw new TiffFehler(KAPUTT);
      besucht.add(stelle);
      if (besucht.size > 2 * SEITEN_HOECHSTENS) break;
      const { verzeichnis, naechstes } = leseVerzeichnis(sicht, le, stelle, rest);
      if ((verzeichnis.zahl(TAG.unterart, 0) & 1) === 0) seiten.push(verzeichnis);
      stelle = naechstes;
    }
    if (seiten.length === 0) throw new TiffFehler(KAPUTT);
    if (seiten.length > SEITEN_HOECHSTENS) throw new TiffFehler(`Die TIFF-Datei hat mehr als ${SEITEN_HOECHSTENS} Seiten.`);
    return { seiten, le };
  } catch (error) {
    // DataView meldet Stellen hinter dem Ende der Datei als RangeError
    throw error instanceof RangeError ? new TiffFehler(KAPUTT) : error;
  }
}

export interface Stueck {
  daten: Uint8Array;
  x: number;
  y: number;
  breite: number;
  hoehe: number;
}

/** Streifen oder Kacheln eines Bildes; Kacheln ragen rechts und unten über das Bild hinaus */
export function stuecke(bytes: Uint8Array, v: Verzeichnis): Stueck[] {
  const [breite, hoehe] = [v.zahl(TAG.breite, 0), v.zahl(TAG.hoehe, 0)];
  const [kachelBreite, kachelHoehe] = [v.zahl(TAG.kachelBreite, 0), v.zahl(TAG.kachelHoehe, 0)];
  const gekachelt = kachelBreite > 0 && kachelHoehe > 0;
  const stellen = v.liste(gekachelt ? TAG.kacheln : TAG.streifen);
  const laengen = v.liste(gekachelt ? TAG.kachelLaenge : TAG.streifenLaenge);
  const [b, h] = gekachelt ? [kachelBreite, kachelHoehe] : [breite, Math.min(v.zahl(TAG.zeilenJeStreifen, hoehe), hoehe)];
  const jeZeile = Math.ceil(breite / b);
  const erwartet = jeZeile * Math.ceil(hoehe / h);
  if (!(erwartet > 0) || stellen.length < erwartet) throw new TiffFehler(KAPUTT);
  return Array.from({ length: erwartet }, (_, i) => {
    const y = Math.floor(i / jeZeile) * h;
    const ab = stellen[i]!;
    // Alte Programme lassen die Länge bei nur einem Streifen weg
    const ende = laengen[i] ? ab + laengen[i] : bytes.length;
    if (ab >= bytes.length || ende > bytes.length) throw new TiffFehler(KAPUTT);
    return { daten: bytes.subarray(ab, ende), x: (i % jeZeile) * b, y, breite: b, hoehe: gekachelt ? h : Math.min(h, hoehe - y) };
  });
}
