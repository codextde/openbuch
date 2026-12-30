import { join } from "node:path";
import { type Firma, HAUPT_NR, ZENTRALE } from "./kontext.ts";

/*
 * Wo die Daten einer Firma liegen, abgeleitet aus DATABASE_URL und DOCUMENTS_DIR. Die Namen entstehen nur aus der Nummer:
 * Eine Kennung oder ein Firmenname kommt nie in einen Datenbanknamen oder Pfad.
 */

const nameDer = (adresse: string): string => decodeURIComponent(new URL(adresse).pathname.slice(1));

/** Name der Datenbank zu einer Nummer; Postgres kürzt Namen über 63 Byte stillschweigend, deshalb hier ein Fehler */
export function datenbankName(adresse: string, nr: number): string {
  const haupt = nameDer(adresse);
  if (nr === HAUPT_NR) return haupt;
  const name = nr === ZENTRALE.nr ? `${haupt}_zentrale` : `${haupt}_firma_${nr}`;
  if (Buffer.byteLength(name) > 63) throw new Error(`Der Name der Datenbank „${haupt}“ ist zu lang für weitere Firmen.`);
  return name;
}

/** Name der Zentrale; null, wenn der Name der ersten Datenbank für weitere zu lang ist. Dann gibt es auch noch keine */
export function zentraleName(adresse: string): string | null {
  try {
    return datenbankName(adresse, ZENTRALE.nr);
  } catch {
    return null;
  }
}

export function datenbankAdresse(adresse: string, nr: number): string {
  if (nr === HAUPT_NR) return adresse;
  const url = new URL(adresse);
  url.pathname = `/${encodeURIComponent(datenbankName(adresse, nr))}`;
  return url.toString();
}

/**
 * Verzeichnis der Dateien einer Firma. Die weiteren liegen unter dem der ersten, weil nur dieses ein Volume ist und im Backup
 * steht; der Dateispeicher der ersten sieht darin nur seine eigenen Ordner aus zwei Hex-Zeichen und `enc`.
 */
export const belegeVerzeichnis = (verzeichnis: string, nr: Firma["nr"]): string =>
  nr === HAUPT_NR ? verzeichnis : join(verzeichnis, "firmen", nr === ZENTRALE.nr ? ZENTRALE.kennung : String(nr));
