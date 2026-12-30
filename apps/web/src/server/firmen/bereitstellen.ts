import postgres from "postgres";
import { datenbankAdresse, datenbankName, zentraleName } from "./ablage.ts";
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
  fehler: string | null;
}

const meldung = (error: unknown): string => {
  const { code } = error as { code?: unknown };
  if (code === "42501") return "Der Anmeldung an der Datenbank fehlt das Recht, Datenbanken anzulegen (docs/mehrere-firmen.md, „Neustart“).";
  if (code === "53100") return "Der Datenbankserver hat keinen Platz mehr.";
  return (error instanceof Error ? error.message : String(error)).slice(0, 500);
};

/** Ob die Zentrale die Zugänge schon hat; eine halb angelegte zählt nicht */
async function zentraleSteht(haupt: postgres.Sql, adressen: Adressen): Promise<boolean> {
  const name = zentraleName(adressen.app);
  if (name === null || !(await gibtDatenbank(haupt, name))) return false;
  const zentrale = verbinden(zu(adressen, ZENTRALE.nr));
  try {
    const [tabelle] = await zentrale<{ da: boolean }[]>`select to_regclass('public.openbuch_firmen') is not null as da`;
    return tabelle!.da && (await zentrale`select 1 from openbuch_firmen where nr = ${HAUPT_NR}`).length > 0;
  } finally {
    await zentrale.end();
  }
}

async function zentraleAnlegen(haupt: postgres.Sql, adressen: Adressen, migrieren: Lauf["migrieren"], umschalten?: () => Promise<void>): Promise<void> {
  await anlegen(haupt, datenbankName(adressen.app, ZENTRALE.nr));
  await migrieren(zu(adressen, ZENTRALE.nr));
  const zentrale = verbinden(zu(adressen, ZENTRALE.nr));
  try {
    await zugaengeAufteilen(haupt, zentrale, umschalten);
  } finally {
    await zentrale.end();
  }
}

/**
 * `migrieren` ist der Lauf aus migrate.ts für eine Datenbank. Misslingt etwas Neues, die erste Bestellung samt Zentrale eingeschlossen,
 * steht der Grund am Auftrag und die übrigen Firmen starten; misslingt eine bestehende, startet OpenBuch nicht, wie bei der ersten.
 */
export async function firmenBereitstellen(adressen: Adressen, migrieren: Lauf["migrieren"], umschalten?: () => Promise<void>): Promise<string[]> {
  const haupt = verbinden(adressen);
  try {
    await haupt`select pg_advisory_lock(${FIRMEN_LOCK})`;
    if (!(await zentraleSteht(haupt, adressen))) {
      const [bestellt] = await haupt`select 1 from openbuch_firmen where stand = 'bestellt' limit 1`;
      if (!bestellt) return [];
      try {
        await zentraleAnlegen(haupt, adressen, migrieren, umschalten);
      } catch (error) {
        console.error("Neue Firma: Die Zentrale der Zugänge ließ sich nicht anlegen.", error);
        // Gelang der Umzug noch, stehen die Aufträge schon in der Zentrale; dann macht der nächste Lauf dort weiter
        await haupt`update openbuch_firmen set fehler = ${meldung(error)} where stand = 'bestellt'`;
        return [];
      }
    } else await zentraleAnlegen(haupt, adressen, migrieren);
    const zentrale = verbinden(zu(adressen, ZENTRALE.nr));
    try {
      const firmen = await zentrale<Zeile[]>`select nr, name, stand, fehler from openbuch_firmen where nr <> ${HAUPT_NR} order by nr`;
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

/** Eine Datenbank, die schon Personen kennt, gehörte einer anderen Firma, etwa vor dem Einspielen eines Backups */
async function verlangeLeer(adressen: Adressen, name: string): Promise<void> {
  const sql = verbinden(adressen);
  try {
    const [tabelle] = await sql<{ da: boolean }[]>`select to_regclass('public."user"') is not null as da`;
    if (tabelle!.da && (await sql`select 1 from "user" limit 1`).length > 0)
      throw new Error(`Unter dem Namen ${name} liegt schon eine Datenbank mit Daten. Benenne sie auf dem Datenbankserver um, dann entsteht die neue Firma.`);
  } finally {
    await sql.end();
  }
}

/** Neu angelegt wird nur für einen Auftrag: Fehlt die Datenbank einer bestehenden Firma, sind Daten verloren, und eine leere verdeckte das */
async function datenbankBereit({ haupt, adressen }: Lauf, { nr, stand }: Zeile): Promise<void> {
  const name = datenbankName(adressen.app, nr);
  const da = await gibtDatenbank(haupt, name);
  if (stand === "bestellt") return da ? verlangeLeer(zu(adressen, nr), name) : anlegen(haupt, name);
  if (!da) throw new Error(`Die Datenbank ${name} fehlt. Spiel ein Backup ein (docs/installation-wiederherstellen.md) oder gib ihr diesen Namen zurück.`);
}

async function eineFirma(lauf: Lauf, firma: Zeile): Promise<boolean> {
  const { nr, name, stand, fehler } = firma;
  const { zentrale, adressen, migrieren } = lauf;
  try {
    await datenbankBereit(lauf, firma);
    await migrieren(zu(adressen, nr));
  } catch (error) {
    if (stand === "aktiv") throw new Error(`Die Firma „${name}“ startet nicht. ${meldung(error)}`, { cause: error });
    console.error(`Firma „${name}“ (${stand}):`, error);
    await zentrale`update openbuch_firmen set fehler = ${meldung(error)} where nr = ${nr}`;
    return false;
  }
  if (stand === "bestellt") await zentrale`update openbuch_firmen set stand = 'bereit', fehler = null where nr = ${nr} and stand = 'bestellt'`;
  else if (fehler !== null) await zentrale`update openbuch_firmen set fehler = null where nr = ${nr}`;
  return true;
}
