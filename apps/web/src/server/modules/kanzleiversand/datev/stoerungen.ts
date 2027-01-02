import { kalenderjahr, MONTHS } from "@haben/core";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { datevUebertragungen, datevVerbindungen, type Uebertragungsstand } from "../../../db/openbuch/datev-verbindung.ts";
import { bestaetigungen, laufAngaben, laufspalten } from "./monate.ts";
import { verbindung } from "./konto.ts";
import { buchungenVon, vergaben } from "./stapelbuchungen.ts";

/* Was bei DATEV auf einen Menschen wartet: für die Benachrichtigungen und, bei einem früheren Mandanten, für die Seite */

const u = datevUebertragungen;

export interface DatevStoerung {
  id: string;
  titel: string;
  text: string;
}

const AUSGANG: Partial<Record<Uebertragungsstand, string>> = {
  uebertragen: "ist bei DATEV und außerdem von Hand bestätigt",
  fehler: "ging nicht an DATEV",
  ungewiss: "ist vielleicht nicht ganz bei DATEV",
  doppelt: "steht doppelt bei DATEV",
};

const monatstitel = (monat: string) => `${MONTHS[Number(monat.slice(5)) - 1]} ${kalenderjahr(`${monat}-01`)}`;
/** Bewiesen und daneben von einem Menschen bestätigt: einmal gemeldet, danach steht es im Monat */
const geradeGemischt = and(eq(u.umgebung, "produktion"), gt(u.auchBestaetigtAm, sql`now() - interval '1 day'`));
const offeneFrage = or(eq(u.status, "ungewiss"), and(eq(u.status, "doppelt"), isNull(u.entschiedenVon)));

/**
 * Was bei einem Mandanten ungeklärt blieb, mit dem OpenBuch nicht mehr verbunden ist. In der Monatsliste steht nur der verbundene; ohne
 * das hier erführe niemand, ob der alte die Buchungen noch bekam.
 */
export async function datevUngeklaert() {
  const v = datevVerbindungen;
  const [zeilen, verbundene] = await Promise.all([
    db
      .select({ ...laufspalten, umgebung: u.umgebung, mandant: u.mandant, monat: u.monat })
      .from(u)
      .leftJoin(schema.user, eq(schema.user.id, u.erstelltVon))
      .where(offeneFrage)
      .orderBy(u.monat, asc(u.erstelltAm)),
    db.select({ umgebung: v.id, mandant: v.mandant }).from(v),
  ]);
  const wer = await bestaetigungen("");
  return zeilen
    .filter((z) => !verbundene.some((w) => w.umgebung === z.umgebung && w.mandant === z.mandant))
    .map(({ monat, ...z }) => ({ ...laufAngaben(z, wer), titel: monatstitel(monat) }));
}
export type DatevUngeklaert = Awaited<ReturnType<typeof datevUngeklaert>>[number];

/** Abgelehnte, von denen noch etwas offen ist: Nicht, wenn die Buchungen inzwischen anders bei der Kanzlei sind oder ein Mensch entschieden hat */
async function gescheiterte(mandant: string): Promise<Set<string>> {
  const ziel = { umgebung: "produktion", mandant } as const;
  const zeilen = await db
    .select({ id: u.id, monat: u.monat, art: u.art, status: u.status, entschiedenVon: u.entschiedenVon })
    .from(u)
    .where(and(eq(u.umgebung, ziel.umgebung), eq(u.mandant, mandant)))
    .orderBy(asc(u.erstelltAm));
  const juengste = [...new Map(zeilen.map((z) => [z.monat, z])).values()].filter((z) => z.status === "fehler" && z.entschiedenVon === null);
  if (juengste.length === 0) return new Set();
  const vergeben = await vergaben(ziel);
  const offen = await Promise.all(juengste.map(async ({ id, art }) => art === "belege" || [...(await buchungenVon(id))].some((b) => !vergeben.has(b))));
  return new Set(juengste.filter((_, i) => offen[i]).map((z) => z.id));
}

/** Nur aus der Produktion: Anmeldung abgelaufen, Monat abgelehnt, ungeklärt, doppelt oder bewiesen und außerdem bestätigt */
export async function datevStoerungen(): Promise<DatevStoerung[]> {
  const meldung = (z: { id: string; status: Uebertragungsstand; meldung: string | null }, titel: string, wo = ""): DatevStoerung => ({
    // Dieselbe Übertragung kann erst offen und Tage später da oder doppelt sein
    id: z.status === "doppelt" || z.status === "uebertragen" ? `${z.id}:${z.status}` : z.id,
    ...{ titel: `${titel} ${AUSGANG[z.status]}${wo}`, text: z.meldung ?? "Sieh unter Exporte › DATEV nach." },
  });
  const fruehere = (await datevUngeklaert())
    .filter((z) => z.umgebung === "produktion")
    .map((z) => meldung(z, z.titel, ` (Mandant ${z.mandant.replace("-", " / ")})`));
  const row = await verbindung("produktion");
  const ohne = row?.mandant ? [...(await gescheiterte(row.mandant))] : [];
  const laeufe = await db
    .select({ id: u.id, monat: u.monat, status: u.status, meldung: u.meldung })
    .from(u)
    .where(or(geradeGemischt, and(eq(u.umgebung, "produktion"), eq(u.mandant, row?.mandant ?? ""), or(offeneFrage, inArray(u.id, ohne)))))
    .orderBy(u.monat, asc(u.erstelltAm));
  const abgelaufen = row?.mandant &&
    row.entzogenAm && {
      id: `anmeldung:${row.entzogenAm.toISOString()}`,
      titel: "Anmeldung bei DATEV abgelaufen",
      text: "Verbinde OpenBuch neu. Monate, die noch keine drei Tage warten, gehen dann von selbst weiter.",
    };
  return [...fruehere, ...(abgelaufen ? [abgelaufen] : []), ...laeufe.map((z) => meldung(z, monatstitel(z.monat)))];
}
