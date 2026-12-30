/** Eine Seite der Hilfe, wie sie der Build in /hilfe/seiten.json legt (website/openbuch/seitenliste.ts) */
export interface HilfeSeite {
  /** Datei in docs/ ohne .md */
  seite: string;
  titel: string;
  worum: string;
  /** Anker und Überschrift */
  abschnitte: [id: string, titel: string][];
}
