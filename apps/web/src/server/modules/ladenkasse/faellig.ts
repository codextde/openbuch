import { KASSE_SELBST, schliesseVergessene } from "./ablauf/abschluss.ts";
import { bucheOffene } from "./ablauf/buchen.ts";
import { sichereFaellige } from "./pruefung/sichern.ts";

/** Stündlich: gestern vergessene Kassentage abschließen, Liegengebliebenes buchen, Aufzeichnungen der TSE ins Archiv holen */
export async function runDueLadenkassen(jetzt = new Date()): Promise<{ gesichert: number; fehler: string[] }> {
  const offen = await schliesseVergessene(jetzt);
  const ungebucht = await bucheOffene(KASSE_SELBST.id, jetzt);
  const { gesichert, fehler } = await sichereFaellige(KASSE_SELBST.id, jetzt);
  return {
    gesichert,
    fehler: [
      ...offen.map(({ kasse, fehler: text }) => `Kasse „${kasse}“ nicht abgeschlossen: ${text}`),
      ...ungebucht.map(({ text, fehler: grund }) => `${text} nicht gebucht: ${grund}`),
      ...fehler,
    ],
  };
}
