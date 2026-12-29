import { eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { UserError } from "../../../errors.ts";
import { ablegenDocument, deleteDocument } from "../ablegen.ts";
import type { documentInputSchema } from "../beleg-schema.ts";
import { lockOpen, updateDocumentIn } from "../beleg-speichern.ts";
import { eingabeAusStand } from "../beleg-stand-eingabe.ts";
import { DocumentError } from "../document-error.ts";
import { loadPositionen } from "../positionen.ts";
import { belegArchivieren } from "./archivieren.ts";

/* Mehrere markierte Belege auf einmal löschen, ablegen, archivieren oder einer Kategorie zuordnen. Jeder für sich: Einer, bei dem es nicht geht, hält die übrigen nicht auf */

type Kategorie = NonNullable<NonNullable<ReturnType<typeof documentInputSchema.parse>["positions"]>[number]["category"]>;

export type Sammelauftrag =
  | { aktion: "loeschen" }
  | { aktion: "ablegen"; grund: string }
  | { aktion: "kategorie"; category: Kategorie }
  | { aktion: "archivieren" | "zurueckholen" };

export interface Sammelergebnis {
  erledigt: number;
  /** Was nicht ging, je Beleg mit Namen und Grund */
  offen: { name: string; grund: string }[];
}

/**
 * Setzt die Kategorie an einer einzigen Position oder an jeder, die noch keine hat; eine schon aufgeteilte bleibt, wie sie ist.
 * `eingabeAusStand` lässt alle anderen Angaben des Belegs stehen.
 */
async function kategorieSetzen(actor: string, id: string, category: Kategorie): Promise<void> {
  await withActor(actor, async (tx) => {
    const doc = await lockOpen(tx, id);
    if (doc.abgelegtAm) throw new DocumentError("Der Beleg ist abgelegt.");
    const amounts = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, id));
    const eingabe = eingabeAusStand(doc, amounts, await loadPositionen(id, tx));
    const positionen = eingabe.positions ?? [];
    if (positionen.length === 0) throw new DocumentError("Der Beleg hat noch keinen Betrag.");
    const einzige = positionen.length === 1;
    if (!einzige && positionen.every((p) => p.category)) throw new DocumentError("Der Beleg ist schon auf Kategorien aufgeteilt.");
    const neu = positionen.map((p) => (einzige || !p.category ? { ...p, category, ownAccountId: p.category === category ? p.ownAccountId : null } : p));
    await updateDocumentIn(tx, id, { ...eingabe, positions: neu }, { positionenBehalten: true });
  });
}

function einzeln(actor: string, id: string, auftrag: Sammelauftrag): Promise<void> {
  if (auftrag.aktion === "loeschen") return deleteDocument(actor, id);
  if (auftrag.aktion === "ablegen") return ablegenDocument(actor, id, auftrag.grund || null);
  if (auftrag.aktion === "kategorie") return kategorieSetzen(actor, id, auftrag.category);
  return belegArchivieren(actor, id, auftrag.aktion === "archivieren");
}

export async function belegeSammeln(actor: string, ids: string[], auftrag: Sammelauftrag): Promise<Sammelergebnis> {
  const ergebnis: Sammelergebnis = { erledigt: 0, offen: [] };
  for (const id of new Set(ids)) {
    const [doc] = await db
      .select({ supplierName: schema.documents.supplierName, filename: schema.documents.filename })
      .from(schema.documents)
      .where(eq(schema.documents.id, id));
    // Schon weg, etwa in einem zweiten Tab gelöscht
    if (!doc) continue;
    try {
      await einzeln(actor, id, auftrag);
      ergebnis.erledigt++;
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      ergebnis.offen.push({ name: doc.supplierName || doc.filename, grund: error.message });
    }
  }
  return ergebnis;
}
