import type { Cents } from "@haben/core";
import { asc } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { posten } from "../../db/openbuch/posten.ts";
import { LEERER_STAND, postenBestaende } from "./bestand.ts";
import { type Posten, postenSichtbar } from "./buchung.ts";

/** Ein Posten, auf den sich eine Zahlung buchen lässt */
export interface PostenZurWahl {
  id: string;
  art: Posten["art"];
  bezeichnung: string;
  partner: string;
  /** Vereinbarter Betrag, solange noch nichts gebucht ist */
  betrag: Cents | null;
  /** Positiv: der Betrieb schuldet; negativ: er bekommt */
  bestand: Cents;
}

/** Offene Posten und solche, auf die noch nichts gebucht ist; ausgeglichene fehlen */
export async function postenZurWahl(): Promise<PostenZurWahl[]> {
  const [zeilen, staende] = await Promise.all([db.select().from(posten).orderBy(asc(posten.beginn), asc(posten.bezeichnung)), postenBestaende()]);
  return zeilen
    .filter((p) => postenSichtbar(p.art))
    .map((p) => ({ p, stand: staende.get(p.id) ?? LEERER_STAND }))
    .filter(({ p, stand }) => stand.bestand !== 0 || (stand.bewegungen === 0 && p.art !== "reisekosten"))
    .map(({ p, stand }) => ({ id: p.id, art: p.art, bezeichnung: p.bezeichnung, partner: p.partner, betrag: p.betrag, bestand: stand.bestand }));
}
