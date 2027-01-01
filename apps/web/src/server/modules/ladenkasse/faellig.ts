import { KASSE_SELBST, schliesseVergessene } from "./ablauf/abschluss.ts";
import { bucheOffene } from "./ablauf/buchen.ts";
import { fehlertext } from "../../fehlertext.ts";
import { alleKassen } from "./einrichten.ts";
import { sichereFaellige, verkauftGerade } from "./pruefung/sichern.ts";
import { verbindungZu } from "./tse/verbinden.ts";

/** Hält jede TSE bereit, die das braucht: Der Selbsttest dauert bis zu einer Minute und soll nie in einen Verkauf fallen */
async function pflegeTse(): Promise<string[]> {
  const fehler: string[] = [];
  const offen = new Map((await alleKassen()).filter(({ kasse }) => kasse.ausserBetriebAm === null).map(({ kasse, tse }) => [tse.id, { kasse, tse }]));
  for (const { kasse, tse } of offen.values()) {
    if (tse.art !== "epson" || (await verkauftGerade(tse.id))) continue;
    await verbindungZu(tse)
      .pflege?.(kasse.seriennummer)
      .catch((error: unknown) => fehler.push(`TSE „${tse.name}“: ${fehlertext(error)}`));
  }
  return fehler;
}

/** Stündlich: gestern vergessene Kassentage abschließen, Liegengebliebenes buchen, Aufzeichnungen der TSE ins Archiv holen */
export async function runDueLadenkassen(jetzt = new Date()): Promise<{ gesichert: number; fehler: string[] }> {
  const ungepflegt = await pflegeTse();
  const offen = await schliesseVergessene(jetzt);
  const ungebucht = await bucheOffene(KASSE_SELBST.id, jetzt);
  const { gesichert, fehler } = await sichereFaellige(KASSE_SELBST.id, jetzt);
  return {
    gesichert,
    fehler: [
      ...ungepflegt,
      ...offen.map(({ kasse, fehler: text }) => `Kasse „${kasse}“ nicht abgeschlossen: ${text}`),
      ...ungebucht.map(({ text, fehler: grund }) => `${text} nicht gebucht: ${grund}`),
      ...fehler,
    ],
  };
}
