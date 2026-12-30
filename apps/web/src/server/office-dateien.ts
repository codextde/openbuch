import { gekuerzterDateiname } from "@haben/core";
import { type GepruefteDatei, type HochgeladeneDatei, pdfOderBildPruefen } from "./datei-pruefen.ts";
import { MAX_DOCUMENT_SIZE } from "./grenzen.ts";
import { sha256Of, sniff } from "./storage.ts";

/*
 * Unterlagen dürfen neben PDF und Bild auch Word-, Excel- und PowerPoint-Dateien sein. OpenBuch erkennt sie am Inhalt und
 * liest dafür nur Namen: das Verzeichnis des ZIP (docx, xlsx, pptx) oder die Einträge des älteren Formats (doc, xls, ppt).
 * Entpackt oder geöffnet wird nichts, ausgeliefert werden sie immer als Download (file-response.ts). Mit Makros nimmt es
 * keine an, denn die laufen beim nächsten Öffnen auf dem Rechner des Nutzers.
 */

const ARTEN = [
  { neu: "docx", alt: "doc", ordner: "word/", strom: "WordDocument", mimeNeu: "wordprocessingml.document", mimeAlt: "application/msword" },
  { neu: "xlsx", alt: "xls", ordner: "xl/", strom: "Workbook", mimeNeu: "spreadsheetml.sheet", mimeAlt: "application/vnd.ms-excel" },
  {
    neu: "pptx",
    alt: "ppt",
    ordner: "ppt/",
    strom: "PowerPoint Document",
    mimeNeu: "presentationml.presentation",
    mimeAlt: "application/vnd.ms-powerpoint",
  },
] as const;

const OLE = Buffer.from("d0cf11e0a1b11ae1", "hex");
const ZIP_ENDE = Buffer.from("504b0506", "hex");
const ZIP_EINTRAG = 0x02014b50;
/** Mehr Einträge hat keine Office-Datei; begrenzt die Arbeit an einem gebauten ZIP */
const MAX_EINTRAEGE = 5000;

/** Namen im ZIP aus seinem Verzeichnis am Ende, ohne etwas zu entpacken; null, wenn es keines ist oder nicht aufgeht */
export function zipNamen(bytes: Buffer): string[] | null {
  if (bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return null;
  const ende = bytes.lastIndexOf(ZIP_ENDE);
  if (ende < 0 || ende + 22 > bytes.length) return null;
  const anzahl = bytes.readUInt16LE(ende + 10);
  if (anzahl > MAX_EINTRAEGE) return null;
  const namen: string[] = [];
  // let: Stelle des nächsten Eintrags im Verzeichnis
  let stelle = bytes.readUInt32LE(ende + 16);
  for (const _ of Array(anzahl).keys()) {
    if (stelle + 46 > ende || bytes.readUInt32LE(stelle) !== ZIP_EINTRAG) return null;
    const laenge = bytes.readUInt16LE(stelle + 28);
    namen.push(bytes.toString("utf8", stelle + 46, stelle + 46 + laenge));
    stelle += 46 + laenge + bytes.readUInt16LE(stelle + 30) + bytes.readUInt16LE(stelle + 32);
  }
  return namen;
}

interface OfficeDatei {
  /** Endung, die zum Inhalt gehört */
  endung: string;
  mimeType: string;
  makros: boolean;
}

/** Word, Excel oder PowerPoint nach dem Inhalt; null = etwas anderes */
export function officeDatei(inhalt: Uint8Array): OfficeDatei | null {
  const bytes = Buffer.from(inhalt.buffer, inhalt.byteOffset, inhalt.byteLength);
  if (bytes.subarray(0, 8).equals(OLE)) {
    const hat = (name: string) => bytes.includes(Buffer.from(name, "utf16le"));
    const art = ARTEN.find(({ strom }) => hat(strom));
    return art ? { endung: art.alt, mimeType: art.mimeAlt, makros: hat("_VBA_PROJECT") } : null;
  }
  const namen = zipNamen(bytes);
  const art = namen?.includes("[Content_Types].xml") ? ARTEN.find(({ ordner }) => namen.some((name) => name.startsWith(ordner))) : undefined;
  if (!namen || !art) return null;
  return {
    endung: art.neu,
    mimeType: `application/vnd.openxmlformats-officedocument.${art.mimeNeu}`,
    makros: namen.some((name) => /vbaProject|macrosheets\//i.test(name)),
  };
}

/** Datei einer Unterlage: PDF oder Bild, dazu Office ohne Makros und mit der Endung, die zum Inhalt gehört */
export function unterlagePruefen(file: HochgeladeneDatei, fehler: (meldung: string) => Error): GepruefteDatei {
  const typ = sniff(file.bytes)?.kind ?? "xml";
  if (typ !== "xml" || file.bytes.byteLength === 0 || file.bytes.byteLength > MAX_DOCUMENT_SIZE)
    return pdfOderBildPruefen(file, { art: "Unterlage", typen: ["pdf", "jpeg", "png", "webp", "heic"], fehler });
  const office = officeDatei(file.bytes);
  if (!office) throw fehler(`${file.filename}: Als Unterlage sind PDF, JPEG, PNG, WebP, HEIC, Word, Excel und PowerPoint erlaubt.`);
  if (office.makros) throw fehler(`${file.filename}: enthält Makros. Speichere die Datei ohne Makros oder als PDF.`);
  const name = gekuerzterDateiname(file.filename.split(/[\\/]/).pop() ?? "", 200, "ende");
  if (!name.toLowerCase().endsWith(`.${office.endung}`))
    throw fehler(`${file.filename}: Dem Inhalt nach ist das eine .${office.endung}-Datei. Benenne sie um.`);
  return { sha256: sha256Of(file.bytes), mimeType: office.mimeType, filename: name };
}
