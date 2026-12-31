import { endlos } from "./http.ts";
import type { ShopClient, ShopSeite } from "./types.ts";

/**
 * Bestellungen Seite für Seite, älteste Änderung zuerst: Jede beginnt, wo die vorige aufhörte. Nach `max` Seiten ist Schluss, auch wenn die
 * letzte noch weitere nennt; wer sie gemerkt hat, macht beim nächsten Mal dort weiter.
 */
export async function* shopSeiten(client: ShopClient, von: string, max: number): AsyncGenerator<ShopSeite> {
  // let: Stand der nächsten Seite
  let seit = von;
  // let: zählt die Seiten
  for (let nr = 0; nr < max; nr++) {
    const seite = await client.seite(seit);
    // ePages rückt mit den gelesenen Bestellungen voran: Seine Liste steht fest und wird mit jeder Seite kürzer
    const voran = seite.bis === null || Date.parse(seite.bis) > Date.parse(seit) || (seite.gesehen?.size ?? 0) > 0;
    if (seite.weitere && !voran) throw endlos();
    yield seite;
    if (!seite.weitere || seite.bis === null) return;
    seit = seite.bis;
  }
}
