import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { SEITEN_HOECHSTENS } from "../../../../lib/belegseiten.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { belegDateien as dateien, type Belegseite, belegSeiten as originale } from "../../../db/openbuch/belege.ts";
import { loadFile, sha256Of, sniff, storeFile } from "../../../storage.ts";
import { lockFilesFirst } from "../../../datei-entfernen.ts";
import { textebeneNachUpload } from "../../textebene/index.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { belegVersion } from "../beleg-version.ts";
import { lockOpen } from "../beleg-speichern.ts";
import { MAX_DOCUMENT_SIZE } from "../belegdatei.ts";
import { dateiSeiten } from "../belegseiten.ts";
import { DocumentError } from "../document-error.ts";
import type { UploadOptions } from "../beleg-anlegen.ts";
import { uploadDocument } from "../documents.ts";
import { seitenAlsPdf } from "./seiten-prozess.ts";
import type { Bildart } from "./seiten-worker.ts";

/*
 * Seiten eines ungebuchten Belegs ordnen, drehen, weglassen oder auf mehrere Belege verteilen (BE-031). Die Seiten der
 * Belegdatei und seiner weiteren Dateien werden ein neues PDF; die Ausgangsdateien bleiben gespeichert und am Beleg abrufbar
 * (openbuch_beleg_seiten), denn aufzuheben ist, was eingegangen ist (GoBD, Rz. 131).
 */

type Document = typeof schema.documents.$inferSelect;

export interface Seitenquelle {
  /** ID der weiteren Datei, `beleg` für die Datei des Belegs */
  id: string;
  name: string;
  art: "pdf" | "bild";
  seiten: number;
}

export interface SeitenVorlage {
  /** Stand des Belegs, gegen den gespeichert wird */
  version: string;
  quellen: Seitenquelle[];
}

const HOECHSTENS_SEITEN = 200;

const blattSchema = z.object({
  quelle: z.union([z.literal("beleg"), z.uuid()]),
  seite: z.number().int().min(1).max(SEITEN_HOECHSTENS),
  drehung: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
});
export const seitenSpeichernSchema = z.object({
  id: z.uuid(),
  version: z.iso.datetime(),
  /** Die erste Gruppe bleibt der Beleg, jede weitere wird ein neuer */
  gruppen: z.array(z.array(blattSchema).min(1, "Ein Beleg braucht mindestens eine Seite.").max(HOECHSTENS_SEITEN)).min(1).max(20),
});
export type SeitenSpeichern = z.input<typeof seitenSpeichernSchema>;

/** Warum sich die Seiten nicht bearbeiten lassen; null, wenn es geht */
export function seitenHindernis(doc: Document): string | null {
  if (doc.lockedAt || doc.status !== "neu") return "Seiten lassen sich nur ändern, solange der Beleg nicht gebucht ist.";
  if (istERechnung(doc)) return "Eine E-Rechnung bleibt, wie sie ankam: Es zählen die Daten in der Datei. Häng weitere Dateien an.";
  if (doc.recurringDocumentId) return "Dieser Beleg nutzt die Datei seines Dauerbelegs.";
  return null;
}

async function belegUndQuellen(id: string) {
  const [doc] = await db.select().from(schema.documents).where(eq(schema.documents.id, id));
  if (!doc) throw new DocumentError("Beleg nicht gefunden.");
  const hindernis = seitenHindernis(doc);
  if (hindernis) throw new DocumentError(hindernis);
  const weitere = await db.select().from(dateien).where(eq(dateien.documentId, id)).orderBy(asc(dateien.hinzugefuegtAt), asc(dateien.id));
  const alle = [{ id: "beleg", sha256: doc.sha256, filename: doc.filename, mimeType: doc.mimeType }, ...weitere];
  return { doc, quellen: alle.filter((q) => q.mimeType === "application/pdf" || q.mimeType.startsWith("image/")) };
}

export async function seitenVorlage(nutzer: string, id: string): Promise<SeitenVorlage> {
  const { doc, quellen } = await belegUndQuellen(id);
  const gezaehlt: Seitenquelle[] = [];
  for (const { id: quelle, sha256, filename, mimeType } of quellen) {
    if (mimeType !== "application/pdf") {
      gezaehlt.push({ id: quelle, name: filename, art: "bild", seiten: 1 });
      continue;
    }
    const angaben = await dateiSeiten(nutzer).angaben(sha256, () => loadFile(sha256));
    if (!angaben.ok) throw new DocumentError(`${filename} lässt sich nicht lesen, deshalb lassen sich die Seiten nicht bearbeiten.`);
    if (angaben.seiten > SEITEN_HOECHSTENS)
      throw new DocumentError(`${filename} hat mehr als ${SEITEN_HOECHSTENS} Seiten. So lange Dateien lassen sich hier nicht bearbeiten.`);
    gezaehlt.push({ id: quelle, name: filename, art: "pdf", seiten: angaben.seiten });
  }
  return { version: belegVersion(doc), quellen: gezaehlt };
}

const ohneEndung = (name: string) => name.replace(/\.[^.]+$/, "");

type Quelle = Awaited<ReturnType<typeof belegUndQuellen>>["quellen"][number];
type Gruppe = z.output<typeof seitenSpeichernSchema>["gruppen"][number];

/** Je Gruppe das neue PDF; eine Datei, die unverändert für sich bleibt, wird nicht neu geschrieben */
async function pdfDerGruppe(gruppe: Gruppe, geladen: Map<string, { bytes: Uint8Array; art: "pdf" | Bildart }>): Promise<Uint8Array> {
  const genutzt = [...new Set(gruppe.map((blatt) => blatt.quelle))];
  const pdf = await seitenAlsPdf(
    genutzt.map((id) => geladen.get(id)!),
    gruppe.map(({ quelle, seite, drehung }) => ({ quelle: genutzt.indexOf(quelle), seite, drehung })),
  );
  if (pdf.byteLength > MAX_DOCUMENT_SIZE) throw new DocumentError("Das zusammengestellte PDF wäre größer als 20 MB. Nimm weniger Seiten.");
  return pdf;
}

const seitenAus = (gruppe: Gruppe, quelle: string): Belegseite[] =>
  gruppe.filter((blatt) => blatt.quelle === quelle).map(({ seite, drehung }) => ({ seite, drehung }));

/** Speichert die neue Ordnung und liefert die IDs der dabei neu entstandenen Belege */
export async function seitenSpeichern(actor: string, raw: SeitenSpeichern, optionen: Pick<Partial<UploadOptions>, "background"> = {}): Promise<string[]> {
  const { id, version, gruppen } = seitenSpeichernSchema.parse(raw);
  const { quellen } = await belegUndQuellen(id);
  const alle = gruppen.flat();
  if (new Set(alle.map((blatt) => `${blatt.quelle}/${blatt.seite}`)).size !== alle.length) throw new DocumentError("Jede Seite darf nur einmal vorkommen.");
  if (alle.some((blatt) => !quellen.some((q) => q.id === blatt.quelle)))
    throw new DocumentError("Die Dateien des Belegs haben sich geändert. Lade die Seite neu.");
  const geladen = new Map<string, { bytes: Uint8Array; art: "pdf" | Bildart }>();
  for (const quelle of quellen) {
    const bytes = await loadFile(quelle.sha256);
    geladen.set(quelle.id, { bytes, art: sniff(bytes)!.kind as "pdf" | Bildart });
  }
  const pdfs: Uint8Array[] = [];
  for (const gruppe of gruppen) pdfs.push(await pdfDerGruppe(gruppe, geladen));
  const [eigene, ...neue] = pdfs;
  const name = ohneEndung(quellen[0]?.filename ?? "Beleg").slice(0, 180);

  await belegdateiErsetzen(actor, { id, version, quellen, gruppe: gruppen[0]!, pdf: eigene!, filename: `${name}.pdf` });
  await textebeneNachUpload({ quelle: "beleg", id }, eigene!);
  const ids: string[] = [];
  for (const [i, pdf] of neue.entries()) {
    const { id: neuId } = await uploadDocument(actor, { bytes: pdf, filename: `${name} (${i + 2}).pdf` }, optionen);
    await withActor(actor, (tx) => tx.insert(originale).values(herkunft(neuId, quellen, gruppen[i + 1]!)));
    ids.push(neuId);
  }
  return ids;
}

const herkunft = (documentId: string, quellen: Quelle[], gruppe: Gruppe) =>
  quellen
    .map((q) => ({ documentId, quelleSha256: q.sha256, quelleFilename: q.filename, seiten: seitenAus(gruppe, q.id) }))
    .filter((zeile) => zeile.seiten.length > 0);

/** Neue Datei am Beleg, die bisherigen als Originale; seine Angaben bleiben, wie sie sind */
async function belegdateiErsetzen(
  actor: string,
  { id, version, quellen, gruppe, pdf, filename }: { id: string; version: string; quellen: Quelle[]; gruppe: Gruppe; pdf: Uint8Array; filename: string },
): Promise<void> {
  await withActor(actor, async (tx) => {
    const sha256 = sha256Of(pdf);
    await lockFilesFirst(tx, [{ sha256 }]);
    const doc = await lockOpen(tx, id, version);
    const hindernis = seitenHindernis(doc);
    if (hindernis) throw new DocumentError(hindernis);
    const weitere = quellen.filter((q) => q.id !== "beleg");
    const entfernt = weitere.length
      ? await tx
          .delete(dateien)
          .where(
            and(
              eq(dateien.documentId, id),
              inArray(
                dateien.id,
                weitere.map((q) => q.id),
              ),
            ),
          )
          .returning({ id: dateien.id })
      : [];
    if (entfernt.length !== weitere.length) throw new DocumentError("Die Dateien des Belegs haben sich geändert. Lade die Seite neu.");
    // Auch eine Quelle, von der keine Seite übrig ist, bleibt als Original am Beleg
    const schon = new Set((await tx.select({ sha256: originale.quelleSha256 }).from(originale).where(eq(originale.documentId, id))).map((o) => o.sha256));
    // Ein selbst zusammengestelltes PDF ist kein Original: Dessen Quellen stehen schon da
    const zwischenstand = schon.size > 0;
    const neueOriginale = quellen.filter((q) => !schon.has(q.sha256) && !(zwischenstand && q.id === "beleg"));
    if (neueOriginale.length > 0)
      await tx
        .insert(originale)
        .values(neueOriginale.map((q) => ({ documentId: id, quelleSha256: q.sha256, quelleFilename: q.filename, seiten: seitenAus(gruppe, q.id) })));
    await storeFile(pdf, tx);
    await tx
      .update(schema.documents)
      .set({ sha256, filename, mimeType: "application/pdf", size: pdf.byteLength, updatedAt: new Date() })
      .where(eq(schema.documents.id, id));
    // Gehört zur alten Datei; die neue liest textebeneNachUpload
    await tx.delete(schema.fileTexts).where(eq(schema.fileTexts.documentId, id));
  });
}

/** Dateien, aus denen ein Beleg zusammengestellt wurde */
export const belegOriginale = (documentId: string) =>
  db
    .select({ id: originale.id, filename: originale.quelleFilename })
    .from(originale)
    .where(eq(originale.documentId, documentId))
    .orderBy(asc(originale.erstelltAt), asc(originale.quelleFilename));

export async function belegOriginalLaden(id: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const [zeile] = await db.select().from(originale).where(eq(originale.id, id));
  if (!zeile) return null;
  const bytes = await loadFile(zeile.quelleSha256);
  return { bytes, filename: zeile.quelleFilename, mimeType: sniff(bytes)?.mimeType ?? "application/octet-stream" };
}
