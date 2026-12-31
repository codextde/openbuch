import { BESCHEINIGTE_MELDUNGEN, meldegrundText, type MeldungArt } from "@haben/core";
import { type Blatt, blattPdf, companyFilename, namePart } from "@haben/dokumente";
import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { formatDate } from "../../../../lib/format.ts";
import { db, type Db, schema, type Tx } from "../../../db/index.ts";
import { loadCompany } from "../../stammdaten/index.ts";
import { loadLohnbetrieb } from "../lohnbetrieb.ts";

/*
 * Bescheinigung über eine Meldung zur Sozialversicherung (§ 28a Abs. 5 SGB IV, früher § 25 DEÜV): Die Person bekommt den Inhalt
 * jeder Meldung in Textform, die Jahresmeldung bis zum 30. April, nach dem Ende der Beschäftigung sofort. Inhalt ist genau, was
 * der Vermerk „im Portal abgegeben“ festhält, nicht der heutige Stand der Liste.
 */

const f = schema.svPortalFilings;

export interface Meldebescheinigung {
  /** Id des Vermerks */
  id: string;
  employeeId: string;
  titel: string;
  /** Tag der Abgabe */
  datum: string;
  vermerktAm: Date;
  /** Es gibt eine neuere Abgabe derselben Meldung */
  ersetzt: boolean;
}

/** Abgegebene Meldungen der Personen mit Bescheinigung, die älteste zuerst; ohne zurückgenommene Vermerke */
export async function meldebescheinigungen(employeeIds: readonly string[], q: Db | Tx = db): Promise<Meldebescheinigung[]> {
  if (employeeIds.length === 0) return [];
  const ruecknahme = alias(f, "ruecknahme");
  const zeilen = await q
    .select({ id: f.id, employeeId: f.employeeId, gegenstand: f.gegenstand, titel: f.titel, datum: f.datum, vermerktAm: f.createdAt })
    .from(f)
    .where(
      and(
        inArray(f.employeeId, [...employeeIds]),
        inArray(f.art, BESCHEINIGTE_MELDUNGEN as MeldungArt[]),
        isNull(f.revokesId),
        notExists(q.select({ eins: sql`1` }).from(ruecknahme).where(eq(ruecknahme.revokesId, f.id))),
      ),
    )
    .orderBy(asc(f.createdAt), asc(f.id));
  const letzte = new Map(zeilen.map((z) => [z.gegenstand, z.id]));
  return zeilen.map(({ gegenstand, employeeId, ...z }) => ({ ...z, employeeId: employeeId!, ersetzt: letzte.get(gegenstand) !== z.id }));
}

type Werte = (typeof f.$inferSelect)["werte"];

/** Die Abschnitte der Meldung; Felder ohne Wert standen auch im Portal leer */
export function meldungAbschnitte(werte: Werte): NonNullable<Blatt["abschnitte"]> {
  const titel = [...new Set(werte.map((w) => w.abschnitt))];
  return titel.flatMap((t) => {
    const felder = werte
      .filter((w) => w.abschnitt === t && w.wert !== "")
      .map((w) => ({ name: w.name, wert: w.name === "Meldegrund" ? meldegrundText(w.wert) : w.wert }));
    return felder.length > 0 ? [{ titel: t, punkte: [], felder }] : [];
  });
}

/** PDF für die Person; null, wenn es zu dem Vermerk keine Bescheinigung gibt */
export async function meldebescheinigungPdf(id: string, heute: string): Promise<{ pdf: Uint8Array; filename: string; employeeId: string } | null> {
  const [zeile] = await db.select().from(f).where(eq(f.id, id));
  if (!zeile?.employeeId) return null;
  const stand = (await meldebescheinigungen([zeile.employeeId])).find((m) => m.id === id);
  if (!stand) return null;
  const [company, betrieb] = await Promise.all([loadCompany(), loadLohnbetrieb()]);
  const pdf = await blattPdf({
    titel: "Meldung zur Sozialversicherung",
    firma: company,
    einleitung: "Diese Angaben hat der Betrieb der Sozialversicherung gemeldet. Du bekommst sie nach § 28a Abs. 5 SGB IV.",
    angaben: [
      { name: "Meldung", wert: zeile.titel },
      { name: "Gemeldet am", wert: formatDate(zeile.datum) },
      ...(betrieb.betriebsnummer ? [{ name: "Betriebsnummer", wert: betrieb.betriebsnummer }] : []),
      ...(stand.ersetzt ? [{ name: "Stand", wert: "Ersetzt: Die Meldung ist danach berichtigt worden. Es gilt die neuere Bescheinigung." }] : []),
    ],
    abschnitte: [
      ...meldungAbschnitte(zeile.werte),
      {
        titel: "Prüfen und aufheben",
        punkte: [
          {
            text: "Vergleich Namen, Versicherungsnummer, Zeitraum und Entgelt mit deinen Abrechnungen und heb das Blatt auf: Es belegt deine Zeiten für die Rente. Stimmt etwas nicht, sag es dem Betrieb. Er berichtigt die Meldung.",
          },
        ],
      },
    ],
    stand: heute,
  });
  return { pdf, filename: companyFilename(`SV-Meldung-${namePart(zeile.titel)}`, company.name, "pdf"), employeeId: zeile.employeeId };
}
