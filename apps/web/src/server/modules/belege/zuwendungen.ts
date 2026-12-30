import {
  type Cents,
  inCents,
  type WirtschaftsjahrEinstellung,
  wirtschaftsjahrZu,
  ZUWENDUNG_ARTEN,
  ZUWENDUNG_KATEGORIEN,
  type ZuwendungArt,
  zuwendungsgrenze,
} from "@haben/core";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { zuwendungen } from "../../db/openbuch/zuwendungen.ts";
import { isUniqueViolation } from "../../errors.ts";
import { today } from "../../today.ts";
import { formatMonthLabel } from "../../../lib/month-picker.ts";
import { firmaDesBelegs, loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { copyHospitality } from "./bewirtung.ts";
import { DocumentError } from "./document-error.ts";

/*
 * Empfänger von Geschenken und freiwilligen Leistungen an einem Beleg und was jede Person im Zeitraum der Freigrenze
 * (packages/core/src/zuwendungen.ts) zusammen bekommen hat. Reine Aufzeichnung: Sie ändert keine Buchung.
 */

export const zuwendungSchema = z.object({
  documentId: z.uuid(),
  art: z.enum(ZUWENDUNG_ARTEN),
  empfaenger: z
    .string()
    .transform((name) => name.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Trag den Empfänger ein.").max(120, "Der Name hat höchstens 120 Zeichen.")),
  betrag: inCents(z.number().int().min(1, "Trag einen Betrag über 0 € ein.").max(10_000_000_00)),
});

export interface Zuwendungsbeleg {
  documentId: string;
  lieferant: string;
  datum: string | null;
  /** In „Geschenke bis 50 €“ gebucht, also vom Gewinn abgezogen */
  abgezogen: boolean;
}

export interface Zuwendungszeile {
  id: string;
  art: ZuwendungArt;
  empfaenger: string;
  betrag: Cents;
  /** Im Zeitraum der Freigrenze, mit diesem Beleg */
  zusammen: Cents;
  grenze: Cents;
  /** Übrige Belege derselben Person in diesem Zeitraum */
  weitere: Zuwendungsbeleg[];
}

const d = schema.documents;
const schluessel = (name: string) => name.toLowerCase();

/** Beginn und Name des Zeitraums, in dem die Freigrenze gilt: Wirtschaftsjahr oder Kalendermonat des Belegs */
function zeitraum(art: ZuwendungArt, tag: string, einstellung: WirtschaftsjahrEinstellung) {
  if (art === "mitarbeiter") return { von: `${tag.slice(0, 7)}-01`, name: formatMonthLabel(tag.slice(0, 7)) };
  const { von, bezeichnung } = wirtschaftsjahrZu(tag, einstellung);
  return { von, name: bezeichnung };
}

const imZeitraum = (art: ZuwendungArt, tag: string) =>
  art === "mitarbeiter"
    ? sql`date_trunc('month', ${d.documentDate}) = date_trunc('month', ${tag}::date)`
    : sql`haben_wirtschaftsjahr(${d.documentDate}) = haben_wirtschaftsjahr(${tag}::date)`;

/** Der Beleg hat eine Position in einer dieser Kategorien; Altbestand trägt sie am Beleg */
const inKategorie = (kategorien: readonly string[]) => sql<boolean>`(${inArray(d.category, [...kategorien])} is true or exists (
  select 1 from document_splits s where s.document_id = ${d.id} and s.category in (${sql.join(
    kategorien.map((k) => sql`${k}`),
    sql`, `,
  )})))`;

/** Was diese Personen im Zeitraum bekommen haben; stornierte und abgelegte Belege zählen nicht, der offene immer */
async function imZeitraumBekommen(art: ZuwendungArt, documentId: string, tag: string, namen: readonly string[]) {
  return db
    .select({
      name: sql<string>`lower(${zuwendungen.empfaenger})`,
      betrag: zuwendungen.betrag,
      documentId: d.id,
      lieferant: d.supplierName,
      datum: d.documentDate,
      abgezogen: inKategorie(["geschenke"]),
    })
    .from(zuwendungen)
    .innerJoin(d, eq(d.id, zuwendungen.documentId))
    .leftJoin(schema.documentCancellations, eq(schema.documentCancellations.documentId, d.id))
    .where(
      and(
        eq(zuwendungen.art, art),
        inArray(sql`lower(${zuwendungen.empfaenger})`, [...namen]),
        or(
          eq(d.id, documentId),
          and(imZeitraum(art, tag), isNull(schema.documentCancellations.id), isNull(d.abgelegtAm), inKategorie(ZUWENDUNG_KATEGORIEN[art])),
        ),
      ),
    )
    .orderBy(asc(d.documentDate), asc(d.id));
}

export async function zuwendungenDesBelegs(documentId: string) {
  const [beleg] = await db.select({ datum: d.documentDate, serviceFrom: d.serviceFrom, serviceTo: d.serviceTo }).from(d).where(eq(d.id, documentId));
  if (!beleg) throw new DocumentError("Beleg nicht gefunden.");
  // Ohne Belegdatum zählt der Entwurf im laufenden Zeitraum
  const tag = beleg.datum ?? today();
  const company = await loadCompany();
  const einstellung = wirtschaftsjahrEinstellung(company);
  const eigene = await db.select().from(zuwendungen).where(eq(zuwendungen.documentId, documentId)).orderBy(asc(zuwendungen.angelegtAt), asc(zuwendungen.id));
  const zeilen: Zuwendungszeile[] = [];
  for (const art of ZUWENDUNG_ARTEN) {
    const jeArt = eigene.filter((zeile) => zeile.art === art);
    if (jeArt.length === 0) continue;
    const alle = await imZeitraumBekommen(
      art,
      documentId,
      tag,
      jeArt.map((zeile) => schluessel(zeile.empfaenger)),
    );
    const grenze = zuwendungsgrenze(art, zeitraum(art, tag, einstellung).von);
    for (const { id, empfaenger, betrag } of jeArt) {
      const person = alle.filter((zeile) => zeile.name === schluessel(empfaenger));
      zeilen.push({
        id,
        art,
        empfaenger,
        betrag,
        zusammen: person.reduce((summe, zeile) => summe + zeile.betrag, 0),
        grenze,
        weitere: person
          .filter((zeile) => zeile.documentId !== documentId)
          .map((zeile) => ({ documentId: zeile.documentId, lieferant: zeile.lieferant, datum: zeile.datum, abgezogen: zeile.abgezogen })),
      });
    }
  }
  const namen = await db
    .selectDistinct({ art: zuwendungen.art, empfaenger: zuwendungen.empfaenger })
    .from(zuwendungen)
    .orderBy(asc(zuwendungen.empfaenger))
    .limit(500);
  const angabe = (art: ZuwendungArt) => {
    const { von, name } = zeitraum(art, tag, einstellung);
    return { zeitraum: name, grenze: zuwendungsgrenze(art, von), namen: namen.filter((n) => n.art === art).map((n) => n.empfaenger) };
  };
  const firma = await firmaDesBelegs(db, company, { ...beleg, documentDate: beleg.datum });
  return {
    zeilen,
    arten: { geschenk: angabe("geschenk"), mitarbeiter: angabe("mitarbeiter") },
    // § 9b Abs. 1 EStG: Die Grenze gilt netto, ohne Vorsteuerabzug brutto
    brutto: firma.kleinunternehmer || firma.ohneVorsteuerabzug,
  };
}

/** Der stornierte oder abgelegte Beleg bleibt, wie er ist */
async function pruefeBeleg(tx: Tx, documentId: string): Promise<void> {
  const [beleg] = await tx.select({ abgelegtAm: d.abgelegtAm }).from(d).where(eq(d.id, documentId)).for("update");
  if (!beleg) throw new DocumentError("Beleg nicht gefunden.");
  const c = schema.documentCancellations;
  const [storno] = await tx.select({ id: c.id }).from(c).where(eq(c.documentId, documentId));
  if (beleg.abgelegtAm || storno) throw new DocumentError("Der Beleg ist storniert oder abgelegt; seine Empfänger ändern sich nicht mehr.");
}

export async function zuwendungEintragen(actor: string, eingabe: z.input<typeof zuwendungSchema>): Promise<void> {
  const zeile = zuwendungSchema.parse(eingabe);
  try {
    await withActor(actor, async (tx) => {
      await pruefeBeleg(tx, zeile.documentId);
      await tx.insert(zuwendungen).values(zeile);
    });
  } catch (error) {
    if (!isUniqueViolation(error, "openbuch_zuwendungen_empfaenger")) throw error;
    throw new DocumentError("Diese Person steht schon in der Liste. Entferne sie, um den Betrag zu ändern.");
  }
}

export async function zuwendungEntfernen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [zeile] = await tx.select({ documentId: zuwendungen.documentId }).from(zuwendungen).where(eq(zuwendungen.id, id));
    if (!zeile) return;
    await pruefeBeleg(tx, zeile.documentId);
    await tx.delete(zuwendungen).where(eq(zuwendungen.id, id));
  });
}

/** Beim Neu erfassen eines stornierten Belegs: Bewirtung und Empfänger von Geschenken und Leistungen */
export async function copyBelegangaben(tx: Tx, vonId: string, nachId: string, positionen: Parameters<typeof copyHospitality>[3]): Promise<void> {
  await copyHospitality(tx, vonId, nachId, positionen);
  await tx.execute(sql`
    insert into openbuch_zuwendungen (document_id, art, empfaenger, betrag, angelegt_at)
    select ${nachId}, art, empfaenger, betrag, angelegt_at from openbuch_zuwendungen where document_id = ${vonId}
    on conflict do nothing`);
}
