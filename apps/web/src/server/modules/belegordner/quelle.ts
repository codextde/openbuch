import { UserError } from "../../errors.ts";

/* Vertrag zwischen dem Lauf und einer Quelle: ein Ordner auf dem Server, über WebDAV oder in der Cloud */

export class OrdnerError extends UserError {}

export interface OrdnerDatei {
  name: string;
  /** Kennung beim Anbieter, wo der Name nicht genügt: Google Drive erlaubt denselben zweimal */
  id?: string;
  groesse: number;
  /** Größe und Zeit, ETag oder Prüfsumme; ändert sich mit dem Inhalt */
  kennzeichen: string;
  /** Nur OneDrive: womit der Anbieter beim Verschieben selbst prüft, ob es noch dieselbe Fassung ist */
  fassung?: string;
  /** Gerade erst angekommen, wird womöglich noch geschrieben; bleibt sie bis zu einem späteren Lauf gleich, ist sie fertig (lauf.ts) */
  frisch: boolean;
}

export interface Quelle {
  /** Dateien direkt im Ordner, ohne Unterordner, versteckte und halbfertige */
  liste(): Promise<OrdnerDatei[]>;
  lesen(name: string, id?: string): Promise<Uint8Array>;
  /**
   * Verschiebt eine übernommene Datei in den Unterordner; überschreibt dort nichts. false: Seit der Liste liegt dort eine andere Fassung, etwa
   * weil der Scanner immer denselben Namen nimmt. Sie bleibt liegen, sonst käme sie ungelesen in den Unterordner.
   */
  ablegen(datei: OrdnerDatei): Promise<boolean>;
}

/** So lange nach der letzten Änderung wartet OpenBuch: Übers Netz kommt eine große Datei stückweise an */
const RUHE_MS = 60_000;

/** `serverzeit` ist die Uhr des Servers, damit eine falsch gehende nichts ändert. Ohne lesbare Zeit frisch, bis sie unverändert bleibt (lauf.ts) */
export const nochFrisch = (serverzeit: number, geaendert: string): boolean => !(serverzeit - Date.parse(geaendert) >= RUHE_MS);
export const serverzeit = (response: Response): number => Date.parse(response.headers.get("date") ?? "") || Date.now();

export async function begrenzt(response: Response, max: number): Promise<Uint8Array<ArrayBuffer>> {
  const teile: Uint8Array<ArrayBuffer>[] = [];
  // let: zählt beim Lesen mit
  let groesse = 0;
  for await (const teil of response.body ?? []) {
    groesse += teil.length;
    if (groesse > max) throw new OrdnerError("ist größer als 20 MB");
    teile.push(teil);
  }
  return new Uint8Array(await new Blob(teile).arrayBuffer());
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
