import { AKTE_ARTEN, type AkteArt, akteDateiname, akteZeitText, journalZeitraum, type LohnjournalDaten, monatsname } from "@haben/core";
import { desc, eq, sql } from "drizzle-orm";
import { user } from "../../db/auth-schema.ts";
import { db, schema } from "../../db/index.ts";
import { personalakte, personalakteZugriffe } from "../../db/openbuch/personalakte.ts";
import { loadFile } from "../../storage.ts";
import { ENDUNGEN } from "./dokumente.ts";

/*
 * Jeder Blick in ein Dokument und jeder Download steht im Protokoll, bevor die Datei hinausgeht: hochgeladene Unterlagen und
 * alles, was OpenBuch zur Person erzeugt. Scheitert der Eintrag, gibt es auch die Datei nicht.
 */

export interface Zugriff {
  employeeId: string;
  dokumentId?: string;
  gegenstand: string;
}

export async function protokolliere(actor: string, zugriffe: readonly Zugriff[], herunterladen: boolean): Promise<void> {
  if (zugriffe.length === 0) return;
  const art = herunterladen ? "heruntergeladen" : "angesehen";
  // Nicht `withActor`, das für lesende Zugänge abbricht: Gerade was sie ansehen, gehört ins Protokoll
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('haben.actor', ${actor}, true)`);
    await tx.insert(personalakteZugriffe).values(zugriffe.map((z) => ({ ...z, art: art as "heruntergeladen" | "angesehen", userId: actor })));
  });
}

/** Lohnjournal eines Monats oder Jahres, ein Eintrag je Person darin */
export const journalProtokollieren = (
  actor: string,
  j: Pick<LohnjournalDaten, "jahr" | "monat"> & { employeeIds: readonly string[] },
  herunterladen: boolean,
): Promise<void> =>
  protokolliere(
    actor,
    j.employeeIds.map((employeeId) => ({ employeeId, gegenstand: `Lohnjournal ${journalZeitraum(j)}` })),
    herunterladen,
  );

/** „Arbeitsvertrag 15.09.2026“, „Entgeltabrechnung März 2026“ */
export const gegenstandVon = (art: AkteArt, zeit: string): string => `${AKTE_ARTEN[art].label} ${akteZeitText(zeit)}`;

/** Ein hochgeladenes Dokument mit Eintrag im Protokoll; null, wenn es das nicht gibt */
export async function dokumentOeffnen(actor: string, id: string, herunterladen: boolean) {
  const [d] = await db
    .select({ d: personalakte, personalnummer: schema.employees.personalnummer, vorname: schema.employees.vorname, nachname: schema.employees.nachname })
    .from(personalakte)
    .innerJoin(schema.employees, eq(schema.employees.id, personalakte.employeeId))
    .where(eq(personalakte.id, id));
  if (!d) return null;
  await protokolliere(actor, [{ employeeId: d.d.employeeId, dokumentId: id, gegenstand: gegenstandVon(d.d.art, d.d.zeit) }], herunterladen);
  return { bytes: await loadFile(d.d.sha256), mimeType: d.d.mimeType, filename: akteDateiname({ ...d, ...d.d, endung: ENDUNGEN[d.d.mimeType] ?? "bin" }) };
}

/** Festgeschriebene Entgeltabrechnung; ein Entwurf gehört noch nicht zur Akte */
export async function abrechnungProtokollieren(actor: string, payslipId: string, herunterladen: boolean): Promise<void> {
  const p = schema.payslips;
  const [zeile] = await db.select({ employeeId: p.employeeId, year: p.year, month: p.month, lockedAt: p.lockedAt }).from(p).where(eq(p.id, payslipId));
  if (zeile?.lockedAt)
    await protokolliere(
      actor,
      [{ employeeId: zeile.employeeId, gegenstand: `${AKTE_ARTEN.entgeltabrechnung.label} ${monatsname(zeile.year, zeile.month)}` }],
      herunterladen,
    );
}

export const jahresdokumentProtokollieren = (actor: string, art: "lohnkonto" | "lstb", employeeId: string, jahr: number): Promise<void> =>
  protokolliere(actor, [{ employeeId, gegenstand: gegenstandVon(art, String(jahr)) }], true);

/** Protokoll aus dem SV-Meldeportal, wenn es zu einer Person gehört */
export async function meldungProtokollieren(actor: string, id: string, herunterladen: boolean): Promise<void> {
  const f = schema.svPortalFilings;
  const [zeile] = await db.select({ employeeId: f.employeeId, titel: f.titel }).from(f).where(eq(f.id, id));
  if (zeile?.employeeId) await protokolliere(actor, [{ employeeId: zeile.employeeId, gegenstand: zeile.titel }], herunterladen);
}

/** Letzte Zugriffe auf die Akte einer Person */
export async function letzteZugriffe(employeeId: string, anzahl = 50) {
  const z = personalakteZugriffe;
  return db
    .select({ id: z.id, gegenstand: z.gegenstand, art: z.art, wer: user.name, am: z.zugriffAt })
    .from(z)
    .leftJoin(user, eq(user.id, z.userId))
    .where(eq(z.employeeId, employeeId))
    .orderBy(desc(z.zugriffAt))
    .limit(anzahl);
}
