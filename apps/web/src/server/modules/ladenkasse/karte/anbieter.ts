import type { KartenanbieterArt } from "../../../db/openbuch/ladenkasse-karte.ts";
import { LadenkasseError } from "../fehler.ts";
import { oeffne } from "../tse/verbinden.ts";
import type { KartengeraetRow } from "./lesen.ts";
import type { Kartenanbieter } from "./schnittstelle.ts";
import { stripeKarten } from "./stripe.ts";
import { sumupKarten } from "./sumup.ts";

export interface Kartenzugang {
  anbieter: KartenanbieterArt;
  schluessel: string;
  haendler: string;
}

export const kartenanbieter = ({ anbieter, schluessel, haendler }: Kartenzugang, geraet = ""): Kartenanbieter =>
  anbieter === "sumup" ? sumupKarten({ schluessel, haendler, geraet }) : stripeKarten({ schluessel, geraet });

export function anbieterZu(row: KartengeraetRow): Kartenanbieter {
  if (!row.ciphertext) throw new LadenkasseError(`Das Kartengerät „${row.name}“ ist nicht mehr verbunden.`);
  const { schluessel } = oeffne<{ schluessel: string }>({ ciphertext: row.ciphertext });
  return kartenanbieter({ anbieter: row.anbieter, schluessel, haendler: row.haendler }, row.geraet);
}
