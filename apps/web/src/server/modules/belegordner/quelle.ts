import { UserError } from "../../errors.ts";

/* Vertrag zwischen dem Lauf und einer Quelle: ein Ordner auf dem Server oder über WebDAV */

export class OrdnerError extends UserError {}

export interface OrdnerDatei {
  name: string;
  groesse: number;
  /** Größe und Zeit oder ETag; ändert sich mit dem Inhalt */
  kennzeichen: string;
  /** Gerade erst angekommen, wird womöglich noch geschrieben; bleibt sie bis zu einem späteren Lauf gleich, ist sie fertig (lauf.ts) */
  frisch: boolean;
}

export interface Quelle {
  /** Dateien direkt im Ordner, ohne Unterordner, versteckte und halbfertige */
  liste(): Promise<OrdnerDatei[]>;
  lesen(name: string): Promise<Uint8Array>;
  /** Verschiebt eine übernommene Datei in den Unterordner; überschreibt dort nichts */
  ablegen(name: string): Promise<void>;
}

/** Versteckte, Zwischen- und Sperrdateien von Kopierprogrammen, Browsern, Office und Synchronisation */
export const uebersprungen = (name: string): boolean => /^[.~]|^(Thumbs\.db|desktop\.ini)$|\.(part|tmp|crdownload|filepart|partial|swp)$|~$/i.test(name);

/** „Rechnung.pdf“, „Rechnung (2).pdf“ … bis ein Name frei ist */
export function namensfolge(name: string, nr: number): string {
  if (nr === 1) return name;
  const punkt = name.lastIndexOf(".");
  return punkt > 0 ? `${name.slice(0, punkt)} (${nr})${name.slice(punkt)}` : `${name} (${nr})`;
}

/** Name eines Unterordners: kein Pfad, nichts Verstecktes */
export const zielProblem = (ziel: string): string | null =>
  /[/\\\p{Cc}]/u.test(ziel) || ziel.startsWith(".") ? "Der Unterordner darf keinen Schrägstrich enthalten und nicht mit einem Punkt beginnen." : null;
