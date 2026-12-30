import { einsatzortReihe, type SchonAbgerechnet } from "@haben/core";
import type { z } from "zod";
import { db } from "../../db/index.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { belegeZurWahl } from "./belege.ts";
import { reiseSchema } from "./eingabe.ts";
import { fahrtenImZeitraum } from "./fahrten.ts";
import { ReisenError } from "./fehler.ts";
import { fruehereAmZiel, type Person, personLaden, reiseSichtbar, schonAbgerechnet } from "./person.ts";

/* Was OpenBuch zu einer Reise schon weiß, während jemand sie einträgt */

export const umfeldSchema = reiseSchema.pick({
  id: true,
  reisender: true,
  employeeId: true,
  gbrPartnerNumber: true,
  name: true,
  ziel: true,
  beginn: true,
  ende: true,
});

type Umfeldfrage = z.output<typeof umfeldSchema>;

/** Je Tag, was schon abgerechnet ist; als Liste, damit es im Browser ankommt */
type Schon = [string, NonNullable<ReturnType<SchonAbgerechnet["get"]>>][];

/** Solange die Person noch nicht gewählt ist, gibt es für sie nichts nachzusehen */
async function gewaehltePerson(frage: Umfeldfrage): Promise<Person | null> {
  if (!reiseSichtbar(frage.reisender)) return null;
  try {
    return await personLaden(db, frage, await loadCompany());
  } catch (error) {
    if (error instanceof ReisenError) return null;
    throw error;
  }
}

/** Belege und Fahrten im Zeitraum, schon abgerechnete Tage und seit wann die Person am selben Ziel ist */
export async function reiseUmfeld(frage: Umfeldfrage) {
  const { id, beginn, ende, ziel, reisender } = frage;
  const [belege, fahrten, person] = await Promise.all([
    belegeZurWahl({ beginn, ende, reiseId: id }),
    // Das Fahrtenbuch hat sein eigenes Recht
    sichtDerAnfrage()("anlagen") ? fahrtenImZeitraum({ von: beginn, bis: ende, reiseId: id }) : [],
    gewaehltePerson(frage),
  ]);
  if (!person) return { belege, fahrten, schon: [] as Schon, einsatzortSeit: null };
  const [schon, fruehere] = await Promise.all([
    schonAbgerechnet(db, { ...person, reisender }, { id, beginn, ende }),
    fruehereAmZiel(db, { ...person, reisender }, { ziel, beginn }),
  ]);
  return { belege, fahrten, schon: [...schon], einsatzortSeit: einsatzortReihe(fruehere, beginn) };
}
