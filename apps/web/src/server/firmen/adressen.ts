import postgres from "postgres";
import { datenbankAdresse, zentraleName } from "./ablage.ts";
import { gibtDatenbank } from "./bereitstellen.ts";
import { HAUPT_NR, ZENTRALE } from "./kontext.ts";

interface Datenbank {
  adresse: string;
  archiviert: boolean;
}

/** Alle Datenbanken der Installation, für Werkzeuge ohne laufende App; bestellte ohne Datenbank fehlen */
export async function firmenDatenbanken(adresse: string): Promise<Datenbank[]> {
  const nummern = await firmenNummern(adresse);
  return nummern.map(({ nr, archiviert }) => ({ adresse: datenbankAdresse(adresse, nr), archiviert }));
}

export const firmenAdressen = async (adresse: string): Promise<string[]> => (await firmenDatenbanken(adresse)).map((datenbank) => datenbank.adresse);

async function firmenNummern(adresse: string): Promise<{ nr: number; archiviert: boolean }[]> {
  const haupt = postgres(adresse, { max: 1, onnotice: () => undefined });
  const erste = { nr: HAUPT_NR, archiviert: false };
  const name = zentraleName(adresse);
  try {
    if (name === null || !(await gibtDatenbank(haupt, name))) return [erste];
  } finally {
    await haupt.end();
  }
  const zentrale = postgres(datenbankAdresse(adresse, ZENTRALE.nr), { max: 1, onnotice: () => undefined });
  try {
    const firmen = await zentrale<{ nr: number; archiviert: boolean }[]>`select nr, stand = 'archiviert' as archiviert from openbuch_firmen
      where nr <> ${HAUPT_NR} and stand <> 'bestellt' order by nr`;
    return [erste, { nr: ZENTRALE.nr, archiviert: false }, ...firmen];
  } finally {
    await zentrale.end();
  }
}
