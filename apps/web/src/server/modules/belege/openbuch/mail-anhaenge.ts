import { gekuerzterDateiname } from "@haben/core";
import { zipLesen } from "@haben/import/entpack-grenze";
import type { Attachment } from "mailparser";
import { MAX_DOCUMENT_SIZE } from "../../../grenzen.ts";

/*
 * Anhänge einer Mail als einzelne Dateien. Manche Shops und Portale schicken ihre Rechnungen gesammelt als ZIP: OpenBuch entpackt
 * es und behandelt jede Datei darin wie einen eigenen Anhang.
 */

export interface MailDatei {
  bytes: Uint8Array;
  filename: string;
  /** Woraus sie kommt, bei einer Datei aus einem ZIP dieses */
  anhang: Attachment;
}

interface Problem {
  filename: string;
  grund: string;
}

/** Aus allen ZIP einer Mail zusammen, so viele wie beim Hochladen auf einmal */
const DATEIEN_HOECHSTENS = 50;
/** Alle ZIP einer Mail zusammen entpackt; Rechnungen sind PDF und Bilder und werden dabei kaum größer */
const ENTPACKT_HOECHSTENS = 200 * 1024 * 1024;

/** Was die ZIP einer Mail noch hergeben dürfen: Je ZIP gezählt, füllten viele kleine zusammen den Speicher */
interface Rest {
  dateien: number;
  bytes: number;
}

const basis = (pfad: string) => pfad.split(/[\\/]/).at(-1)!;
/** Ordner und was macOS, Windows und versteckte Dateien dazulegen */
const beiwerk = (pfad: string) =>
  basis(pfad) === "" || basis(pfad).startsWith(".") || pfad.startsWith("__MACOSX/") || /^(?:thumbs\.db|desktop\.ini)$/i.test(basis(pfad));
const nameVon = (pfad: string) => gekuerzterDateiname(basis(pfad)) || "Beleg";

const istZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

/** Der Inhalt eines ZIP oder als Text, warum es sich nicht öffnen lässt; null für jede andere Datei, auch für Word und Excel, die selbst ZIP sind */
function ausZip({ bytes, filename, anhang }: MailDatei, rest: Rest): { dateien: MailDatei[]; probleme: Problem[] } | string | null {
  if (!istZip(bytes)) return null;
  const eintraege: { pfad: string; groesse: number }[] = [];
  const stand = { office: false };
  try {
    // Erst nur das Verzeichnis: Was zu viel oder zu groß ist, wird gar nicht erst entpackt. zipLesen bricht bei jedem Eintrag ab, der größer ist, als dort steht
    zipLesen(bytes, ({ name: pfad, size, originalSize }) => {
      if (pfad === "[Content_Types].xml" || pfad === "mimetype") stand.office = true;
      // Ein Verzeichnis kann Millionen Einträge nennen; einer über der Grenze genügt, um das ZIP abzulehnen
      if (!beiwerk(pfad) && eintraege.length <= DATEIEN_HOECHSTENS) eintraege.push({ pfad, groesse: Math.max(size, originalSize) });
      return false;
    });
    if (stand.office) return null;
    // Bit 0 am ersten Eintrag: verschlüsselt (PKWARE APPNOTE, 4.4.4)
    if (bytes[6]! & 1) return `${filename}: Das ZIP ist mit einem Passwort geschützt.`;
    if (eintraege.length === 0) return `${filename}: Das ZIP ist leer.`;
    if (eintraege.length > rest.dateien)
      return `${filename}: Zusammen enthalten die ZIP der E-Mail mehr als ${DATEIEN_HOECHSTENS} Dateien. Lade sie in mehreren Schritten hoch.`;
    if (new Set(eintraege.map(({ pfad }) => pfad)).size < eintraege.length) return `${filename}: Im ZIP heißen mehrere Dateien gleich. Lade sie einzeln hoch.`;
    const passend = eintraege.filter(({ groesse }) => groesse <= MAX_DOCUMENT_SIZE);
    const summe = passend.reduce((bisher, { groesse }) => bisher + groesse, 0);
    if (summe > rest.bytes) return `${filename}: Das ZIP ist entpackt zu groß. Lade die Belege einzeln hoch.`;
    rest.dateien -= eintraege.length;
    rest.bytes -= summe;
    const pfade = new Set(passend.map(({ pfad }) => pfad));
    const inhalt = zipLesen(bytes, ({ name }) => pfade.has(name));
    return {
      dateien: Object.entries(inhalt).map(([pfad, daten]) => ({ bytes: daten, filename: nameVon(pfad), anhang })),
      probleme: eintraege.filter(({ pfad }) => !pfade.has(pfad)).map(({ pfad }) => ({ filename: nameVon(pfad), grund: `${nameVon(pfad)}: größer als 20 MB.` })),
    };
  } catch {
    // Etwa eine beschädigte Word-Datei
    return /\.zip$/i.test(filename) ? `${filename}: Das ZIP ist beschädigt und lässt sich nicht öffnen.` : null;
  }
}

/** Die Dateien aus den Anhängen und, welches ZIP aus welchem Grund keine hergab */
export function mailDateien(anhaenge: readonly Attachment[]): { dateien: MailDatei[]; probleme: Problem[] } {
  const dateien: MailDatei[] = [];
  const probleme: Problem[] = [];
  const rest: Rest = { dateien: DATEIEN_HOECHSTENS, bytes: ENTPACKT_HOECHSTENS };
  for (const [index, anhang] of anhaenge.entries()) {
    const filename = gekuerzterDateiname(anhang.filename ?? "") || `Anhang-${index + 1}`;
    const datei = { bytes: new Uint8Array(anhang.content), filename, anhang };
    const inhalt = ausZip(datei, rest);
    if (typeof inhalt === "string") probleme.push({ filename, grund: inhalt });
    else {
      dateien.push(...(inhalt?.dateien ?? [datei]));
      probleme.push(...(inhalt?.probleme ?? []));
    }
  }
  return { dateien, probleme };
}
