import { type BareinnahmeAngabe, datumDeutsch, type Cents, SCHON_ERFASST } from "@haben/core";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { ladenkasseBuchungen } from "../../../db/openbuch/ladenkasse.ts";
import { ladenkasseOffen } from "../../../db/openbuch/ladenkasse-offen.ts";
import { today } from "../../../today.ts";
import { ladenbuch } from "../../bank/index.ts";
import { bucheKassenausgabe } from "../../belege/index.ts";
import { LadenkasseError } from "../fehler.ts";
import type { Bediener } from "./lesen.ts";
import { inReihe } from "./reihe.ts";

/*
 * Kassendifferenz ins Kassenbuch. Ihr Beleg ist signiert, sobald gezählt ist; was dahintersteckt, weiß nur ein Mensch. Erst
 * mit Ursache und Steuer wird sie gebucht: ein Fehlbetrag als Aufwand mit Eigenbeleg, ein Überschuss als Bareinnahme.
 */

export interface OffeneDifferenz {
  vorgangId: string;
  kasse: string;
  seriennummer: string;
  nummer: number;
  datum: string;
  /** Negativ: Es fehlt Geld */
  differenz: Cents;
}

/** Signierte Differenzen echter Kassen, die nicht im Kassenbuch stehen, die älteste zuerst */
export const offeneDifferenzen = async (): Promise<OffeneDifferenz[]> =>
  (await ladenkasseOffen(db))
    .filter(({ art }) => art === "differenz")
    .map(({ id, kasse, seriennummer, nummer, tag, betrag }) => ({ vorgangId: id, kasse, seriennummer, nummer, datum: tag, differenz: betrag }));

export const differenzSchema = z.object({
  vorgangId: z.uuid(),
  ursache: z.string().trim().min(3, "Schreib kurz dazu, was du weißt.").max(200),
  /** Nur bei einem Überschuss: welcher Umsatz vermutlich dahintersteckt */
  steuer: ladenbuch.bareinnahmeSteuerSchema.nullable().default(null),
  ...ladenbuch.bareinnahmeKostenSchema.shape,
});

/** Zeile des Kassenbuchs zu einem Eigenbeleg, der am Ende diese Kennzeichnung trägt */
async function zeileZumEigenbeleg(kennzeichen: string) {
  const [c, d, p] = [schema.cashEntries, schema.documents, schema.documentSplits];
  const [row] = await db
    .select({ id: c.id, notiz: d.note, kost1Id: p.kost1Id, kost2Id: p.kost2Id })
    .from(c)
    .innerJoin(d, eq(d.id, c.documentId))
    .leftJoin(p, eq(p.documentId, d.id))
    .where(
      and(
        isNotNull(c.documentId),
        sql`${c.reversesId} is null and right(${d.note}, ${kennzeichen.length}) = ${kennzeichen}`,
        sql`not exists (select 1 from cash_entries r where r.reverses_id = ${c.id})`,
      ),
    );
  return row;
}

export async function bucheDifferenz(bediener: Bediener, input: z.input<typeof differenzSchema>, jetzt = new Date()): Promise<void> {
  const { vorgangId, ursache, steuer, ...kosten } = differenzSchema.parse(input);
  await inReihe(`differenz:${vorgangId}`, async () => {
    const offen = (await offeneDifferenzen()).find((d) => d.vorgangId === vorgangId);
    if (!offen) throw new LadenkasseError("Diese Differenz steht schon im Kassenbuch.");
    const { datum, differenz, kasse, seriennummer, nummer } = offen;
    const text = `Kassendifferenz laut Zählung vom ${datumDeutsch(datum)}`;
    // Der Name einer Kasse kann wechseln und später einer anderen gehören, ihre Seriennummer nicht
    const beleg = `(Ladenkasse ${kasse}, Beleg ${nummer}, ${seriennummer})`;
    const kennzeichen = `, Beleg ${nummer}, ${seriennummer})`;
    const merke = { vorgangId, createdBy: bediener.id };
    if (differenz > 0) {
      if (!steuer) throw new LadenkasseError("Wähle, mit welcher Umsatzsteuer der Überschuss gebucht wird.");
      const einnahme = { datum, betrag: differenz, text: `${text}: ${ursache} ${beleg}`, steuer: steuer as BareinnahmeAngabe, ...kosten };
      await withActor(bediener.id, async (tx) => {
        const row = await ladenbuch.bucheKassenueberschuss(tx, einnahme);
        await tx.insert(ladenkasseBuchungen).values({ ...merke, cashEntryId: row.id });
      });
      return;
    }
    // Der Eigenbeleg entsteht in eigenen Transaktionen. Blieb davon einer ohne Verweis liegen, gilt er
    const liegen = await zeileZumEigenbeleg(kennzeichen);
    if (!liegen) {
      const zeile = { kategorie: "sonstiges" as const, wofuer: text, betrag: -differenz, ...kosten };
      await bucheKassenausgabe(bediener, { date: datum, empfaenger: "Kassendifferenz", grund: `${ursache} ${beleg}`, zeilen: [zeile] }, today(jetzt));
    }
    const zeile = (liegen ?? (await zeileZumEigenbeleg(kennzeichen)))!;
    await withActor(bediener.id, (tx) => tx.insert(ladenkasseBuchungen).values({ ...merke, cashEntryId: zeile.id }));
    const gleich =
      zeile.notiz.includes(`: ${ursache} (Ladenkasse `) && zeile.kost1Id === (kosten.kost1Id ?? null) && zeile.kost2Id === (kosten.kost2Id ?? null);
    if (liegen && !gleich)
      throw new LadenkasseError(`Die Differenz steht schon im Kassenbuch: ${zeile.notiz}. Deine Änderung ist nicht erfasst.`, { felder: [SCHON_ERFASST] });
  });
}
