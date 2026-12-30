import postgres from "postgres";
import { datenbankAdresse, datenbankName } from "./ablage.ts";
import { gibtDatenbank } from "./bereitstellen.ts";
import { HAUPT_NR, ZENTRALE } from "./kontext.ts";

/** Adressen aller Datenbanken der Installation, für Werkzeuge ohne laufende App; bestellte ohne Datenbank fehlen */
export async function firmenAdressen(adresse: string): Promise<string[]> {
  const nummern = await firmenNummern(adresse);
  return nummern.map((nr) => datenbankAdresse(adresse, nr));
}

async function firmenNummern(adresse: string): Promise<number[]> {
  const haupt = postgres(adresse, { max: 1, onnotice: () => undefined });
  try {
    if (!(await gibtDatenbank(haupt, datenbankName(adresse, ZENTRALE.nr)))) return [HAUPT_NR];
  } finally {
    await haupt.end();
  }
  const zentrale = postgres(datenbankAdresse(adresse, ZENTRALE.nr), { max: 1, onnotice: () => undefined });
  try {
    const firmen = await zentrale<{ nr: number }[]>`select nr from openbuch_firmen where nr <> ${HAUPT_NR} and stand <> 'bestellt' order by nr`;
    return [HAUPT_NR, ZENTRALE.nr, ...firmen.map(({ nr }) => nr)];
  } finally {
    await zentrale.end();
  }
}
