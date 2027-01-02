import { and, eq, isNull, ne, type SQL, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { datevInstanz, datevUebertragungen } from "../../../db/openbuch/datev-verbindung.ts";
import { SYSTEM } from "./konto.ts";

/*
 * Offene Übertragungen, wenn sich um sie herum etwas ändert: ein anderer Server oder ein eingespieltes Backup, ein anderer Mandant oder
 * Client, getrennt, zu lange gewartet. Was DATEV dann schon haben kann, sendet OpenBuch nicht mehr.
 */

const u = datevUebertragungen;
const TAG = 24 * 60 * 60_000;
/** So lange sieht OpenBuch nach einem Stapel, zu dem DATEV keinen Ausgang genannt hat */
export const nachsehenBis = (now = new Date()) => new Date(now.getTime() + 7 * TAG);

/**
 * Server, Zeitlinie, Datenbank und Tabelle: Ein eingespielter Dump legt Datenbank und Tabelle neu an, eine Wiederherstellung aus dem
 * WAL beginnt eine neue Zeitlinie. Ein zurückgesetztes Dateisystem sieht man hier nicht, dann schützt die Liste der Aufträge in DATEV.
 */
const INSTANZ = sql`select (select system_identifier from pg_control_system()) || '/' || substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8)
  || '/' || (select oid from pg_database where datname = current_database()) || '/' || 'openbuch_datev_instanz'::regclass::oid as instanz`;

const ANDERER_SERVER = "OpenBuch läuft auf einem anderen Server oder mit einem eingespielten Backup weiter und sendet diese Übertragung nicht mehr von selbst.";

/**
 * Beendet offene Übertragungen. Was sicher nicht hinausging, ist wieder frei; beim Rest entscheidet ein Mensch, und OpenBuch sieht weiter
 * nach. `standUnsicher`: Dem eigenen Stand ist nicht zu trauen, dann gilt das für jede mit einem Stapel.
 */
export async function beendeOffene(tx: Tx, welche: SQL | undefined, grund: string, now: Date, standUnsicher = false): Promise<void> {
  const ohneGrund = { code: null, hilfe: null, fertigAm: now, arbeitetBis: null };
  const sicherNicht = standUnsicher ? eq(u.art, "belege") : isNull(u.uebergebenAm);
  await tx
    .update(u)
    .set({ ...ohneGrund, status: "fehler", meldung: grund })
    .where(and(isNull(u.fertigAm), welche, sicherNicht));
  await tx
    .update(u)
    .set({ ...ohneGrund, status: "ungewiss", meldung: `${grund} DATEV kann den Stapel schon haben.`, naechsterLauf: now, nachsehenBis: nachsehenBis(now) })
    .where(and(isNull(u.fertigAm), welche));
}

/**
 * Seit wann OpenBuch auf diesem Server Buch führt. Jeder Minutenlauf hält es fest, auch ohne Verbindung zu DATEV: Nur so fällt ein Backup
 * auf, das älter ist als sie. Was davor an die Kanzlei ging, kann hier fehlen.
 */
export async function fuehrtBuchSeit(now = new Date()): Promise<Date> {
  const [jetzt] = await db.execute<{ instanz: string }>(INSTANZ);
  const { instanz } = jetzt!;
  const [zeile] = await db.select().from(datevInstanz);
  if (zeile?.instanz === instanz) return zeile.seit;
  return withActor(SYSTEM, async (tx) => {
    const geaendert = await tx
      .insert(datevInstanz)
      .values({ instanz, seit: now })
      .onConflictDoUpdate({ target: datevInstanz.id, set: { instanz, seit: now }, setWhere: ne(datevInstanz.instanz, instanz) })
      .returning({ seit: datevInstanz.seit });
    // Ein Auftrag bei DATEV lässt sich weiter abfragen, gesendet wird dabei nichts
    if (geaendert.length > 0) await beendeOffene(tx, ne(u.status, "pruefung"), ANDERER_SERVER, now, true);
    return (await tx.select().from(datevInstanz))[0]!.seit;
  });
}
