import { abziehbarerAnteil, firmaDesBetriebs, gemischterAbzug, hatMehrereBetriebe, saetzeOhneVorsteuerabzug, uebernommeneAnteile } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { schema, type Tx } from "../../../db/index.ts";
import { belegAngaben, type Vorsteueranteile } from "../../../db/openbuch/belege.ts";
import { firmaDesBelegs, loadCompany } from "../../stammdaten/index.ts";
import { betriebeDerPositionen } from "../beleg-betriebe.ts";
import { lockOpen } from "../beleg-speichern.ts";
import type { Document } from "../documents.ts";
import type { Belegposition } from "../positionen.ts";

/* Vorsteueranteile an einem Beleg: vorerst ohne Abzug buchen und die Anteile an eine korrigierte Rechnung weitergeben */

const betraegeVon = (tx: Tx, id: string) => tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));

async function vorherVon(tx: Tx, id: string): Promise<Vorsteueranteile | null> {
  const [zeile] = await tx.select({ vorher: belegAngaben.vorsteuerVorher }).from(belegAngaben).where(eq(belegAngaben.documentId, id));
  return zeile?.vorher ?? null;
}

async function merkeVorher(tx: Tx, documentId: string, vorsteuerVorher: Vorsteueranteile | null): Promise<void> {
  const set = { vorsteuerVorher, geaendertAt: new Date() };
  await tx
    .insert(belegAngaben)
    .values({ documentId, ...set })
    .onConflictDoUpdate({ target: belegAngaben.documentId, set });
}

/** Schreibt die Anteile an einen offenen Beleg; ein Satz ohne eigenen Anteil folgt dem Beleg */
export async function setzeAnteile(tx: Tx, id: string, { beleg, saetze }: Vorsteueranteile): Promise<void> {
  const { documentAmounts: a, documents: d } = schema;
  await tx.update(a).set({ vorsteuerAnteil: null }).where(eq(a.documentId, id));
  for (const { taxRate, anteil } of saetze)
    await tx
      .update(a)
      .set({ vorsteuerAnteil: anteil })
      .where(and(eq(a.documentId, id), eq(a.taxRate, taxRate)));
  await tx.update(d).set({ vorsteuerAnteil: beleg, updatedAt: new Date() }).where(eq(d.id, id));
}

/**
 * Den Beleg vorerst ohne Vorsteuer buchen, weil der Rechnung eine Angabe nach § 14 Abs. 4 UStG fehlt (§ 15 Abs. 1 Satz 1
 * Nr. 1 UStG), und wieder zurück zu den Anteilen von vorher, auch je Steuersatz. Eine berichtigte Rechnung wirkt auf den Tag
 * der ersten zurück (BFH, V R 26/15), der Abzug geht also nicht verloren.
 */
export async function ohneVorsteuer(actor: string, id: string, ohne: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const doc = await lockOpen(tx, id);
    const vorher = await vorherVon(tx, id);
    if (!ohne) {
      await setzeAnteile(tx, id, vorher ?? { beleg: null, saetze: [] });
      if (vorher) await merkeVorher(tx, id, null);
      return;
    }
    // Steht am Beleg inzwischen ein anderer Anteil, zählt der
    if (!vorher || doc.vorsteuerAnteil !== 0) {
      const saetze = (await betraegeVon(tx, id)).flatMap((b) => (b.vorsteuerAnteil === null ? [] : [{ taxRate: b.taxRate, anteil: b.vorsteuerAnteil }]));
      await merkeVorher(tx, id, { beleg: doc.vorsteuerAnteil, saetze });
    }
    await setzeAnteile(tx, id, { beleg: 0, saetze: [] });
  });
}

/** „Neu erfassen“: Mit den Angaben kommt auch der Weg zurück mit */
export async function vorsteuerVorherUebernehmen(tx: Tx, vonId: string, nachId: string): Promise<void> {
  const vorher = await vorherVon(tx, vonId);
  if (vorher) await merkeVorher(tx, nachId, vorher);
}

/**
 * Anteile, die eine korrigierte Rechnung vom ersetzten Beleg erbt, wie beim Duplizieren. War der Beleg nur wegen der fehlenden
 * Angabe ohne Vorsteuer gebucht, gelten die Anteile von davor: Mit der korrigierten Rechnung entfällt der Grund. `abweichend`
 * heißt, dass die Vorsteuer nicht einfach den Firmendaten folgt.
 */
export async function geerbteAnteile(tx: Tx, alt: Document, positionen: readonly Belegposition[]): Promise<Vorsteueranteile & { abweichend: boolean }> {
  const vorher = await vorherVon(tx, alt.id);
  if (vorher && alt.vorsteuerAnteil === 0) return { ...vorher, abweichend: vorher.beleg !== null || vorher.saetze.length > 0 };
  const company = await firmaDesBelegs(tx, await loadCompany(tx), alt);
  const betriebe = await betriebeDerPositionen(tx, positionen, company);
  const betraege = await betraegeVon(tx, alt.id);
  // Der Abzug kommt dann von den Betrieben der Positionen, ein Anteil am Beleg sperrte das Buchen
  if (hatMehrereBetriebe(betriebe) || betraege.some((b) => gemischterAbzug(positionen, b.taxRate) !== null))
    return { beleg: null, saetze: [], abweichend: true };
  // Den Anteil 0 eines Satzes mit Geschenken setzt das Buchen aus der Kategorie (wie duplizieren.ts)
  const ohneAbzug = saetzeOhneVorsteuerabzug(positionen);
  const { beleg, saetze } = uebernommeneAnteile(
    { gebucht: alt.lockedAt !== null, ...alt },
    betraege.map((b) => (ohneAbzug.has(b.taxRate) ? null : b.vorsteuerAnteil)),
    abziehbarerAnteil(firmaDesBetriebs(company, betriebe), null),
  );
  const jeSatz = betraege.flatMap((b, i) => (saetze[i] == null ? [] : [{ taxRate: b.taxRate, anteil: saetze[i] }]));
  return { beleg, saetze: jeSatz, abweichend: beleg !== null || jeSatz.length > 0 };
}
