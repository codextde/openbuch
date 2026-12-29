import { and, eq } from "drizzle-orm";
import { withActor } from "../../../db/actor.ts";
import { schema } from "../../../db/index.ts";
import { belegDateien as dateien, belegSeiten as seiten } from "../../../db/openbuch/belege.ts";
import { loadFile } from "../../../storage.ts";
import { deliverSoon } from "../../ablage/index.ts";
import { insertDocumentIn, type UploadOptions } from "../beleg-anlegen.ts";
import { lockOpen } from "../beleg-speichern.ts";
import { DocumentError } from "../document-error.ts";
import { nachAnlegen } from "../documents.ts";
import { originaleKopieren } from "./weitere-dateien.ts";

/**
 * Macht aus einer weiteren Datei einen eigenen Beleg, etwa wenn eine Rechnung versehentlich an einer anderen hängt. Vom offenen
 * Beleg geht sie weg; am gebuchten bleibt sie, denn dort nimmt niemand mehr etwas heraus. Liefert die ID des neuen Belegs.
 */
export async function weitereDateiAlsBeleg(actor: string, id: string, optionen: Pick<UploadOptions, "background"> = {}): Promise<string> {
  const { neu, file } = await withActor(actor, async (tx) => {
    const [datei] = await tx.select().from(dateien).where(eq(dateien.id, id));
    if (!datei) throw new DocumentError("Diese Datei hängt nicht mehr am Beleg.");
    const [beleg] = await tx.select().from(schema.documents).where(eq(schema.documents.id, datei.documentId)).for("update");
    const bytes = new Uint8Array(await loadFile(datei.sha256));
    const { filename, mimeType } = datei;
    // Erst anlegen, dann abhängen: So sperrt der Speicher die Datei vor dem ersten Eintrag im Audit-Log
    const angelegt = await insertDocumentIn(tx, { bytes, filename, mimeType, note: "", reference: null }, null, {}, true);
    if (angelegt.duplicate) throw new DocumentError("Diese Datei gibt es schon als eigenen Beleg.");
    const herkunft = and(eq(seiten.documentId, datei.documentId), eq(seiten.ergebnis, datei.sha256));
    if (beleg!.lockedAt) await originaleKopieren(tx, await tx.select().from(seiten).where(herkunft), angelegt.id);
    else {
      await lockOpen(tx, datei.documentId);
      await tx.delete(dateien).where(eq(dateien.id, id));
      await tx.update(seiten).set({ documentId: angelegt.id }).where(herkunft);
    }
    return { neu: angelegt, file: { bytes, filename } };
  });
  await nachAnlegen(actor, neu, file, optionen);
  deliverSoon();
  return neu.id;
}
