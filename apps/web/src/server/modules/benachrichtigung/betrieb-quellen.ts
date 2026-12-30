import { datumDeutsch, germanDay, tageBis } from "@haben/core";
import { and, asc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { abrufStoerungen, geseheneBelege } from "../../db/openbuch/handy.ts";
import { loadInboxSettings } from "../belege/index.ts";
import { istSteuerfrist, listFristen } from "../finanzamt/index.ts";
import { loadReminderSettings } from "../mail/index.ts";
import type { Meldung } from "./melden.ts";

/* Woraus betrieb.ts seine Meldungen macht: neue Belege, Steuertermine und Abrufe, die zweimal nacheinander gescheitert sind */

export interface NeuerBeleg {
  id: string;
  name: string;
  /** Wer ihn abgelegt hat, sonst der Dienst */
  von: string | null;
}

/** Offene Belege des letzten Tages, die noch kein Lauf gesehen hat */
export async function neueBelege(q: Pick<typeof db, "select">): Promise<NeuerBeleg[]> {
  const { documents: d, auditLog: a } = schema;
  return q
    .select({ id: d.id, name: sql<string>`coalesce(nullif(${d.supplierName}, ''), ${d.filename})`, von: a.actor })
    .from(d)
    .leftJoin(a, and(eq(a.tableName, "documents"), eq(a.rowId, sql`${d.id}::text`), eq(a.action, "INSERT")))
    .where(
      and(
        eq(d.status, "neu"),
        isNull(d.abgelegtAm),
        isNull(d.lockedAt),
        gte(d.uploadedAt, sql`now() - interval '1 day'`),
        sql`not exists ${q.select({ id: geseheneBelege.id }).from(geseheneBelege).where(eq(geseheneBelege.id, d.id))}`,
      ),
    )
    .orderBy(asc(d.uploadedAt), asc(d.id));
}

const wann = (tage: number) => (tage < 0 ? "überfällig" : tage === 0 ? "heute" : tage === 1 ? "morgen" : `in ${tage} Tagen`);

export interface Termin extends Meldung {
  tage: number;
}

/** Steuerfristen an den Tagen der Erinnerung per E-Mail (Einstellungen › E-Mail) und einmal, wenn sie überfällig sind */
export async function steuertermine(heute: string): Promise<Termin[]> {
  const tageVorher = [...((await loadReminderSettings())?.reminderDays ?? [7, 1])].sort((a, b) => b - a);
  return (await listFristen(heute)).flatMap((frist): Termin[] => {
    if (!istSteuerfrist(frist) || frist.status === "erledigt" || frist.steuerberatung) return [];
    const tage = tageBis(frist.datum, heute);
    if (tage < 0 && (frist.status !== "offen" || frist.art === "einspruch")) return [];
    const stufe = tage < 0 ? "ueberfaellig" : (frist.stufen ?? tageVorher).filter((vorher) => tage <= vorher).at(-1);
    if (stufe === undefined) return [];
    const [titel, text] = [`${frist.titel} ${wann(tage)}`, `Frist am ${datumDeutsch(frist.datum)}`];
    return [{ art: "steuer", schluessel: `steuer:${frist.id}:${stufe}`, titel, text, pfad: frist.link, tage }];
  });
}

/** Ab so vielen Fehlversuchen nacheinander gilt ein Abruf als gescheitert */
const FEHLVERSUCHE = 2;

/** Zählt den letzten Abruf des Postfachs mit, wenn er gescheitert ist; ein gelungener setzt zurück. Jeder Lauf zählt höchstens einmal */
async function zaehlePostfach(): Promise<void> {
  const postfach = await loadInboxSettings();
  const gescheitert = postfach?.enabled && postfach.lastError ? postfach.lastRunAt : null;
  if (!gescheitert) {
    await db.delete(abrufStoerungen).where(eq(abrufStoerungen.quelle, "postfach"));
    return;
  }
  await db
    .insert(abrufStoerungen)
    .values({ quelle: "postfach", seitAt: gescheitert, zuletztAt: gescheitert, versuche: 1 })
    .onConflictDoUpdate({
      target: abrufStoerungen.quelle,
      set: { versuche: sql`${abrufStoerungen.versuche} + 1`, zuletztAt: gescheitert },
      setWhere: lt(abrufStoerungen.zuletztAt, gescheitert),
    });
}

const seitSatz = (am: Date) => `Klappt seit ${datumDeutsch(germanDay(am))} nicht. Bis dahin fehlt, was neu dazukommt.`;

/** Postfach für Belege und Zahlungsdienstleister; die Verbindungen zu Banken meldet geld.ts */
export async function gescheiterteAbrufe(): Promise<Meldung[]> {
  await zaehlePostfach();
  const [postfach] = await db
    .select()
    .from(abrufStoerungen)
    .where(and(eq(abrufStoerungen.quelle, "postfach"), gte(abrufStoerungen.versuche, FEHLVERSUCHE)));
  const dienste = await db.execute<{ id: string; erster: string; name: string; seit: string }>(sql`
    select l.verbindung_id as id, min(l.id) as erster, max(l.verbindung_name) as name, min(l.gestartet_am) as seit
    from abruf_laeufe l
    where l.ergebnis = 'fehler' and l.anbieter not in ('bank', 'wechselkurse') and l.verbindung_id is not null
      and l.id > coalesce((select max(g.id) from abruf_laeufe g where g.verbindung_id = l.verbindung_id and g.ergebnis <> 'fehler'), 0)
    group by l.verbindung_id
    having count(*) >= ${FEHLVERSUCHE} and max(l.gestartet_am) > now() - interval '3 days'`);
  return [
    ...(postfach
      ? [
          {
            art: "postfach",
            schluessel: `postfach:${postfach.seitAt.toISOString()}`,
            titel: "Postfach für Belege nicht erreichbar",
            text: seitSatz(postfach.seitAt),
            pfad: "/belege",
          } satisfies Meldung,
        ]
      : []),
    ...dienste.map(
      ({ id, erster, name, seit }): Meldung => ({
        art: "abruf",
        schluessel: `dienst:${id}:${erster}`,
        titel: `Abruf gescheitert: ${name}`,
        text: seitSatz(new Date(seit)),
        pfad: "/bank/verbindungen",
      }),
    ),
  ];
}
