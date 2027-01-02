import { and, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, type Tx } from "../../../db/index.ts";
import { type DatevUmgebung, datevUebertragungen, datevVerbindungen } from "../../../db/openbuch/datev-verbindung.ts";
import { SYSTEM, verbindungGesperrt } from "./konto.ts";
import { gibFrei } from "./stapelbuchungen.ts";

/*
 * Offene Übertragungen, wenn sich um sie herum etwas ändert: ein eingespieltes Backup, ein anderer Mandant oder Client, getrennt.
 * Was DATEV dann schon haben kann, sendet OpenBuch nicht mehr von selbst.
 */

const u = datevUebertragungen;
const v = datevVerbindungen;

/**
 * Server, Zeitlinie, Datenbank und Tabelle: Ein eingespielter Dump legt Datenbank und Tabelle neu an, eine Wiederherstellung aus dem
 * WAL beginnt eine neue Zeitlinie. Ein zurückgesetztes Dateisystem sieht man hier nicht, das fängt die Nachfrage vor dem Senden ab.
 */
const INSTANZ = sql`select (select system_identifier from pg_control_system()) || '/' || substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8)
  || '/' || (select oid from pg_database where datname = current_database()) || '/' || 'openbuch_datev_verbindungen'::regclass::oid as instanz`;

const WIEDERHERGESTELLT = "OpenBuch wurde aus einem Backup wiederhergestellt und sendet diese Übertragung nicht mehr von selbst.";

/** Von diesen kann keine mehr senden: OpenBuch sieht nur noch nach, ob DATEV den Stapel hat */
export const nurNachsehen = (tx: Tx, welche: SQL | undefined, meldung: string) =>
  tx
    .update(u)
    .set({ status: "suche", meldung, code: null, hilfe: null, versuche: 0, naechsterLauf: sql`now()`, arbeitetBis: null })
    .where(and(isNull(u.fertigAm), ne(u.art, "belege"), ne(u.status, "pruefung"), welche));

/** Gehört die Datenbank noch zu dem Server, auf dem OpenBuch zuletzt mit DATEV sprach? Sonst wurde ein Backup eingespielt */
export async function erkenneWiederherstellung(now = new Date()): Promise<void> {
  const zeilen = await db.select({ id: v.id, instanz: v.instanz }).from(v);
  if (zeilen.length === 0) return;
  const [jetzt] = await db.execute<{ instanz: string }>(INSTANZ);
  const { instanz } = jetzt!;
  for (const { id } of zeilen.filter((z) => z.instanz !== instanz)) {
    await withActor(SYSTEM, async (tx) => {
      const row = await verbindungGesperrt(id, tx);
      if (!row || row.instanz === instanz) return;
      const zumErstenMal = row.instanz === "";
      await tx
        .update(v)
        .set({ instanz, ...(zumErstenMal ? {} : { wiederhergestelltAm: now }) })
        .where(eq(v.id, id));
      if (zumErstenMal) return;
      await nurNachsehen(tx, eq(u.umgebung, id), WIEDERHERGESTELLT);
      await tx
        .update(u)
        .set({ status: "fehler", meldung: `${WIEDERHERGESTELLT} Sende die Belege noch einmal; was DATEV davon hat, nimmt es kein zweites Mal.`, fertigAm: now })
        .where(and(isNull(u.fertigAm), eq(u.umgebung, id), eq(u.art, "belege")));
    });
  }
}

/** Was noch nie hinausging, ist wieder offen; bei allem anderen kann DATEV den Stapel haben, darüber entscheidet ein Mensch */
export async function beendeOffene(tx: Tx, umgebung: DatevUmgebung, grund: string, now: Date): Promise<void> {
  const offen = and(eq(u.umgebung, umgebung), isNull(u.fertigAm));
  const nieGesendet = and(inArray(u.status, ["belege", "stapel"]), eq(u.sendungen, 0));
  const zurueck = await tx
    .update(u)
    .set({ status: "fehler", code: null, hilfe: null, meldung: grund, fertigAm: now })
    .where(and(offen, nieGesendet))
    .returning({ id: u.id });
  for (const { id } of zurueck) await gibFrei(tx, id);
  await tx
    .update(u)
    .set({ status: "ungewiss", code: null, hilfe: null, meldung: `${grund} DATEV kann den Stapel schon haben.`, fertigAm: now })
    .where(offen);
}
