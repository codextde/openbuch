import { and, eq, isNotNull } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { belegAngaben } from "../../../db/openbuch/belege.ts";
import type { BelegZahlung } from "../../../../lib/belegliste.ts";
import { DocumentError } from "../document-error.ts";
import { mitZahlungsstand } from "../zahlungsstand-liste.ts";

/*
 * Erledigte Belege aus der Liste „Gebucht“ nehmen (BE-127). Nur ein Merker für die Ansicht: Buchung, Auswertungen, Export und
 * Aufbewahrung ändern sich nicht.
 */

/** Gebucht und ganz bezahlt oder storniert; ein offener Posten gehört weiter vor Augen */
const erledigt = (beleg: { status: string; zahlung: Pick<BelegZahlung, "stand"> | null }) =>
  beleg.status === "gebucht" && (beleg.zahlung === null || beleg.zahlung.stand === "bezahlt");

/** Ergänzt, ob ein Beleg im Archiv steht. Wird eine Zahlung zurückgenommen, steht er wieder in der Liste. */
export async function mitArchiv<T extends { id: string; status: string; zahlung: Pick<BelegZahlung, "stand"> | null }>(
  belege: readonly T[],
): Promise<(T & { archiviert: boolean })[]> {
  const zeilen = await db.select({ id: belegAngaben.documentId }).from(belegAngaben).where(isNotNull(belegAngaben.archiviertAt));
  const archiv = new Set(zeilen.map((z) => z.id));
  return belege.map((beleg) => ({ ...beleg, archiviert: archiv.has(beleg.id) && erledigt(beleg) }));
}

export async function belegArchivieren(actor: string, id: string, archivieren: boolean): Promise<void> {
  const { documents: d, documentCancellations: c } = schema;
  const [beleg] = await mitZahlungsstand(
    await db.select({ id: d.id, status: d.status, gross: d.gross, cancelledOn: c.date }).from(d).leftJoin(c, eq(c.documentId, d.id)).where(eq(d.id, id)),
  );
  if (!beleg) throw new DocumentError("Beleg nicht gefunden.");
  if (archivieren && beleg.status !== "gebucht") throw new DocumentError("Der Beleg ist noch nicht gebucht.");
  if (archivieren && !erledigt(beleg)) throw new DocumentError("Der Beleg ist noch nicht ganz bezahlt.");
  await withActor(actor, async (tx) => {
    const jetzt = new Date();
    if (archivieren) {
      await tx
        .insert(belegAngaben)
        .values({ documentId: id, archiviertAt: jetzt })
        .onConflictDoUpdate({ target: belegAngaben.documentId, set: { archiviertAt: jetzt, geaendertAt: jetzt } });
      return;
    }
    await tx
      .update(belegAngaben)
      .set({ archiviertAt: null, geaendertAt: jetzt })
      .where(and(eq(belegAngaben.documentId, id), isNotNull(belegAngaben.archiviertAt)));
  });
}
