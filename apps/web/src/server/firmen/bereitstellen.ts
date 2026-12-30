import postgres from "postgres";
import { datenbankAdresse, datenbankName } from "./ablage.ts";
import { zugaengeAufteilen } from "./aufteilen.ts";
import { HAUPT_NR, ZENTRALE } from "./kontext.ts";

/*
 * Legt die Datenbanken bestellter Firmen an und bringt alle auf den Stand der ersten. Läuft in migrate.ts: bei jedem Start,
 * und als Kindprozess gleich nach „Neue Firma“, wenn die Anmeldung der App Datenbanken anlegen darf. Jeder Schritt schaut
 * erst, was schon da ist; nach einem Abbruch macht der nächste Lauf dort weiter.
 */

/** Zwei Container, die gleichzeitig starten, legen nacheinander an */
const FIRMEN_LOCK = 0x686162656e02;

export interface Adressen {
  /** Verbindung der App zur ersten Firma (DATABASE_URL) */
  app: string;
  /** Eigentümerverbindung zur ersten Firma; undefined, wenn die App selbst Eigentümerin ist */
  eigentuemer: string | undefined;
}

const zu = ({ app, eigentuemer }: Adressen, nr: number): Adressen => ({
  app: datenbankAdresse(app, nr),
  eigentuemer: eigentuemer && datenbankAdresse(eigentuemer, nr),
});

const verbinden = ({ app, eigentuemer }: Adressen): postgres.Sql => postgres(eigentuemer ?? app, { max: 1, onnotice: () => undefined });

export async function gibtDatenbank(sql: postgres.Sql, name: string): Promise<boolean> {
  const [zeile] = await sql`select 1 from pg_database where datname = ${name}`;
  return zeile !== undefined;
}

/** Leere Datenbank mit derselben Sortierung wie die erste, sonst stünden Namen je Firma anders in den Listen */
async function anlegen(haupt: postgres.Sql, name: string): Promise<void> {
  if (await gibtDatenbank(haupt, name)) return;
  const [vorlage] = await haupt<{ collate: string; ctype: string; provider: string; locale: string | null }[]>`
    select datcollate as collate, datctype as ctype, datlocprovider as provider,
      coalesce(to_jsonb(d) ->> 'datlocale', to_jsonb(d) ->> 'daticulocale') as locale
    from pg_database d where datname = current_database()`;
  const { collate, ctype, provider, locale } = vorlage!;
  const text = (wert: string) => `'${wert.replaceAll("'", "''")}'`;
  const anbieter =
    provider === "i"
      ? ` locale_provider icu icu_locale ${text(locale ?? "")}`
      : provider === "b"
        ? ` locale_provider builtin builtin_locale ${text(locale ?? "")}`
        : "";
  await haupt.unsafe(
    `create database "${name.replaceAll('"', '""')}" template template0 encoding 'UTF8' lc_collate ${text(collate)} lc_ctype ${text(ctype)}${anbieter}`,
  );
}

interface Zeile {
  nr: number;
  name: string;
  stand: string;
}

const meldung = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * `migrieren` ist der Lauf aus migrate.ts für eine Datenbank. Misslingt eine neue Firma, steht der Grund im Verzeichnis und die
 * übrigen starten; misslingt eine bestehende, startet OpenBuch nicht, wie bei der ersten.
 */
export async function firmenBereitstellen(
  adressen: Adressen,
  migrieren: (adressen: Adressen) => Promise<void>,
  umschalten?: () => Promise<void>,
): Promise<string[]> {
  const haupt = verbinden(adressen);
  try {
    await haupt`select pg_advisory_lock(${FIRMEN_LOCK})`;
    const zentralName = datenbankName(adressen.app, ZENTRALE.nr);
    const [bestellt] = await haupt`select 1 from openbuch_firmen where stand = 'bestellt' limit 1`;
    if (!bestellt && !(await gibtDatenbank(haupt, zentralName))) return [];
    await anlegen(haupt, zentralName);
    await migrieren(zu(adressen, ZENTRALE.nr));
    const zentrale = verbinden(zu(adressen, ZENTRALE.nr));
    try {
      await zugaengeAufteilen(haupt, zentrale, umschalten);
      const firmen = await zentrale<Zeile[]>`select nr, name, stand from openbuch_firmen where nr <> ${HAUPT_NR} order by nr`;
      const fertig: string[] = [];
      for (const firma of firmen) if (await eineFirma({ haupt, zentrale, adressen, migrieren }, firma)) fertig.push(firma.name);
      return fertig;
    } finally {
      await zentrale.end();
    }
  } finally {
    await haupt.end();
  }
}

interface Lauf {
  haupt: postgres.Sql;
  zentrale: postgres.Sql;
  adressen: Adressen;
  migrieren: (adressen: Adressen) => Promise<void>;
}

async function eineFirma({ haupt, zentrale, adressen, migrieren }: Lauf, { nr, name, stand }: Zeile): Promise<boolean> {
  try {
    await anlegen(haupt, datenbankName(adressen.app, nr));
    await migrieren(zu(adressen, nr));
  } catch (error) {
    if (stand !== "bestellt") throw new Error(`Die Datenbank der Firma „${name}“ ließ sich nicht aktualisieren.`, { cause: error });
    console.error(`Neue Firma „${name}“:`, error);
    await zentrale`update openbuch_firmen set fehler = ${meldung(error)} where nr = ${nr}`;
    return false;
  }
  if (stand === "bestellt") await zentrale`update openbuch_firmen set stand = 'bereit', fehler = null where nr = ${nr} and stand = 'bestellt'`;
  return true;
}
