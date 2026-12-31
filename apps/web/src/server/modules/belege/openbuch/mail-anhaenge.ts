import { gekuerzterDateiname } from "@haben/core";
import { EntpackGrenzeError, unzipBegrenzt } from "@haben/import/entpack-grenze";
import type { Attachment } from "mailparser";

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

/** So viele wie beim Hochladen auf einmal */
const DATEIEN_JE_ZIP = 50;
/** Entpackt zusammen; Rechnungen sind PDF und Bilder und werden dabei kaum größer */
const ENTPACKT_HOECHSTENS = 200 * 1024 * 1024;

const basis = (pfad: string) => pfad.split(/[\\/]/).at(-1)!;
/** Ordner und was macOS, Windows und versteckte Dateien dazulegen */
const beiwerk = (pfad: string) =>
  basis(pfad) === "" || basis(pfad).startsWith(".") || pfad.startsWith("__MACOSX/") || /^(?:thumbs\.db|desktop\.ini)$/i.test(basis(pfad));

const istZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5);

/** Der Inhalt eines ZIP oder als Text, warum es sich nicht öffnen lässt; null für jede andere Datei, auch für Word und Excel, die selbst ZIP sind */
function ausZip({ bytes, filename, anhang }: MailDatei): MailDatei[] | string | null {
  if (!istZip(bytes)) return null;
  const pfade: string[] = [];
  try {
    // Erst nur die Namen: Bei zu vielen Dateien wird keine entpackt
    unzipBegrenzt(bytes, undefined, (pfad) => {
      pfade.push(pfad);
      return false;
    });
    if (pfade.some((pfad) => pfad === "[Content_Types].xml" || pfad === "mimetype")) return null;
    // Bit 0 am ersten Eintrag: verschlüsselt (PKWARE APPNOTE, 4.4.4)
    if (bytes[6]! & 1) return `${filename}: Das ZIP ist mit einem Passwort geschützt.`;
    const dateien = pfade.filter((pfad) => !beiwerk(pfad));
    if (dateien.length === 0) return `${filename}: Das ZIP ist leer.`;
    if (dateien.length > DATEIEN_JE_ZIP) return `${filename}: Das ZIP enthält mehr als ${DATEIEN_JE_ZIP} Dateien. Lade sie in mehreren Schritten hoch.`;
    const inhalt = Object.entries(unzipBegrenzt(bytes, { left: ENTPACKT_HOECHSTENS }, (pfad) => !beiwerk(pfad)));
    if (inhalt.length < dateien.length) return `${filename}: Im ZIP heißen mehrere Dateien gleich. Lade sie einzeln hoch.`;
    return inhalt.map(([pfad, daten]) => ({ bytes: daten, filename: gekuerzterDateiname(basis(pfad)) || "Beleg", anhang }));
  } catch (error) {
    // Etwa eine beschädigte Word-Datei
    if (!/\.zip$/i.test(filename)) return null;
    if (error instanceof EntpackGrenzeError) return `${filename}: Das ZIP ist entpackt zu groß. Lade die Belege einzeln hoch.`;
    return `${filename}: Das ZIP ist beschädigt und lässt sich nicht öffnen.`;
  }
}

/** Die Dateien aus den Anhängen und, welches ZIP aus welchem Grund keine hergab */
export function mailDateien(anhaenge: readonly Attachment[]): { dateien: MailDatei[]; probleme: { filename: string; grund: string }[] } {
  const dateien: MailDatei[] = [];
  const probleme: { filename: string; grund: string }[] = [];
  for (const [index, anhang] of anhaenge.entries()) {
    const filename = gekuerzterDateiname(anhang.filename ?? "") || `Anhang-${index + 1}`;
    const datei = { bytes: new Uint8Array(anhang.content), filename, anhang };
    const inhalt = ausZip(datei);
    if (typeof inhalt === "string") probleme.push({ filename, grund: inhalt });
    else dateien.push(...(inhalt ?? [datei]));
  }
  return { dateien, probleme };
}
