import { gekuerzterDateiname } from "@haben/core";
import { and, asc, eq, exists, inArray, notExists, or } from "drizzle-orm";
import { lockFilesFirst, removeFiles } from "../../../datei-entfernen.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { belegDateien as dateien, belegSeiten as seiten } from "../../../db/openbuch/belege.ts";
import { loadFile, sha256Of, sniff, storeFile } from "../../../storage.ts";
import { vorlagenZumSha } from "../vorlagegrundlage.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { belegDateiname } from "../belegdatei.ts";
import { lockOpen } from "../beleg-speichern.ts";
import { DocumentError } from "../document-error.ts";
import { pruefeOhneUeberweisung } from "./ueberwiesen.ts";
import { alsBelegdatei, type Original as TiffOriginal } from "./tiff.ts";

/*
 * Mehrere Dateien an einem Beleg (BE-029, BE-030): die Rechnung und was dazugehört, etwa Lieferschein oder Kassenzettel. Die
 * erste Datei bleibt documents.sha256, an ihr hängen E-Rechnung, Auslesung und Vorschau. Am gebuchten Beleg kommen Dateien
 * nur noch dazu und tragen ihr Datum (Trigger openbuch_beleg_dateien_schutz).
 */

export const WEITERE_DATEIEN_HOECHSTENS = 30;

const spalten = {
  id: dateien.id,
  filename: dateien.filename,
  mimeType: dateien.mimeType,
  nachBuchung: dateien.nachBuchung,
  hinzugefuegtAt: dateien.hinzugefuegtAt,
};

export const weitereDateien = (documentId: string) =>
  db.select(spalten).from(dateien).where(eq(dateien.documentId, documentId)).orderBy(asc(dateien.hinzugefuegtAt), asc(dateien.id));

export async function weitereDateiLaden(id: string): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const [datei] = await db.select().from(dateien).where(eq(dateien.id, id));
  return datei ? { bytes: await loadFile(datei.sha256), filename: datei.filename, mimeType: datei.mimeType } : null;
}

export const weitereDateienVon = (documentIds: string[]) =>
  documentIds.length === 0
    ? Promise.resolve([])
    : db.select().from(dateien).where(inArray(dateien.documentId, documentIds)).orderBy(asc(dateien.hinzugefuegtAt), asc(dateien.id));

interface NeueDatei {
  sha256: string;
  filename: string;
  mimeType: string;
  size: number;
}

/** Hängt schon gespeicherte Dateien an und liefert die Prüfsummen der neuen; was am Beleg schon hängt, zählt nicht noch einmal */
async function eintragen(tx: Tx, beleg: { id: string; sha256: string }, neue: NeueDatei[]): Promise<Set<string>> {
  const da = new Set([
    beleg.sha256,
    ...(await tx.select({ sha256: dateien.sha256 }).from(dateien).where(eq(dateien.documentId, beleg.id))).map((d) => d.sha256),
  ]);
  const dazu = neue.filter((datei, i) => !da.has(datei.sha256) && neue.findIndex((n) => n.sha256 === datei.sha256) === i);
  // da zählt die Hauptdatei mit
  if (da.size - 1 + dazu.length > WEITERE_DATEIEN_HOECHSTENS)
    throw new DocumentError(`Ein Beleg nimmt höchstens ${WEITERE_DATEIEN_HOECHSTENS} weitere Dateien.`);
  if (dazu.length > 0)
    await tx.insert(dateien).values(dazu.map(({ sha256, filename, mimeType, size }) => ({ documentId: beleg.id, sha256, filename, mimeType, size })));
  return new Set(dazu.map((datei) => datei.sha256));
}

/** Vor und nach dem Buchen; das Original des Belegs bleibt unverändert */
export async function weitereDateienAnhaengen(actor: string, documentId: string, files: { bytes: Uint8Array; filename: string }[]): Promise<void> {
  const neue: Awaited<ReturnType<typeof alsBelegdatei>>[] = [];
  for (const file of files) neue.push(await alsBelegdatei(file));
  await withActor(actor, async (tx) => {
    await lockFilesFirst(
      tx,
      neue.flatMap(({ bytes, original }) => [bytes, ...(original ? [original.bytes] : [])]).map((bytes) => ({ sha256: sha256Of(bytes) })),
    );
    const [beleg] = await tx.select().from(schema.documents).where(eq(schema.documents.id, documentId)).for("update");
    if (!beleg) throw new DocumentError("Beleg nicht gefunden.");
    for (const { bytes } of neue) await storeFile(bytes, tx);
    const dazu = await eintragen(
      tx,
      beleg,
      neue.map(({ bytes, filename }) => ({
        sha256: sha256Of(bytes),
        filename: belegDateiname(filename, sniff(bytes)!.kind),
        mimeType: sniff(bytes)!.mimeType,
        size: bytes.byteLength,
      })),
    );
    for (const { bytes, original } of neue) if (original && dazu.delete(sha256Of(bytes))) await originalMerken(tx, documentId, original, sha256Of(bytes));
  });
}

/** Nur an einem ungebuchten Beleg; mit einer zusammengestellten Datei gehen auch deren Originale */
export async function weitereDateiEntfernen(actor: string, id: string): Promise<void> {
  const weg = await withActor(actor, async (tx) => {
    const [datei] = await tx.select().from(dateien).where(eq(dateien.id, id));
    if (!datei) return [];
    await lockOpen(tx, datei.documentId);
    await tx.delete(dateien).where(eq(dateien.id, id));
    const originale = await tx
      .delete(seiten)
      .where(and(eq(seiten.documentId, datei.documentId), eq(seiten.ergebnis, datei.sha256)))
      .returning({ sha256: seiten.quelleSha256 });
    return [datei.sha256, ...originale.map((o) => o.sha256)];
  });
  await removeFiles(weg);
}

/**
 * Legt offene Belege zu einem zusammen: `zielId` behält seine Angaben und bekommt die Dateien der übrigen, die danach weg
 * sind. Aus den Dateien wird nichts umgerechnet, sie hängen unverändert am Beleg.
 */
export async function belegeZusammenlegen(actor: string, zielId: string, andere: string[]): Promise<void> {
  const quellen = [...new Set(andere)].filter((id) => id !== zielId);
  if (quellen.length === 0) throw new DocumentError("Wähl mindestens zwei Belege.");
  await withActor(actor, async (tx) => {
    // Sortiert gesperrt, damit zwei gleichzeitige Aufträge aufeinander warten
    const gesperrt = new Map<string, typeof schema.documents.$inferSelect>();
    for (const id of [zielId, ...quellen].sort()) gesperrt.set(id, await lockOpen(tx, id));
    const ziel = gesperrt.get(zielId)!;
    const weg = quellen.map((id) => gesperrt.get(id)!);
    for (const doc of [ziel, ...weg]) {
      if (doc.recurringDocumentId) throw new DocumentError("Ein Beleg aus einem Dauerbeleg lässt sich nicht zusammenlegen.");
      if (doc.status !== "neu") throw new DocumentError("Zusammenlegen geht nur mit Belegen, die noch zu prüfen sind.");
    }
    // Eine E-Rechnung ist je eine Rechnung und bleibt als Datei des Belegs vorn
    const eRechnung = weg.find(istERechnung);
    if (eRechnung) {
      const name = eRechnung.invoiceNumber || eRechnung.filename;
      throw new DocumentError(
        istERechnung(ziel)
          ? `${name} ist eine eigene E-Rechnung. Zwei Rechnungen bucht man einzeln.`
          : `${name} ist eine E-Rechnung. Wähl sie als den Beleg, der bleibt.`,
      );
    }
    for (const doc of weg) {
      const [vorlage] = await vorlagenZumSha(doc.sha256, tx);
      if (vorlage) throw new DocumentError(`${doc.filename} gehört zur Vorlage „${vorlage.name}“ und bleibt ein eigener Beleg.`);
    }
    await pruefeOhneUeberweisung(tx, weg);
    const mit = await tx.select().from(dateien).where(inArray(dateien.documentId, quellen)).orderBy(asc(dateien.hinzugefuegtAt));
    await eintragen(
      tx,
      ziel,
      weg.flatMap((doc) => [doc, ...mit.filter((datei) => datei.documentId === doc.id)]),
    );
    // Aus welchen Originalen eine der Dateien entstand, wandert mit: Mit dem Beleg gelöscht, räumte OpenBuch die Uploads weg
    await tx.update(seiten).set({ documentId: ziel.id }).where(inArray(seiten.documentId, quellen));
    await tx.delete(schema.documents).where(inArray(schema.documents.id, quellen));
  });
}

/** Neuerfassung nach einem Storno: Auch die weiteren Dateien und die Originale gehören wieder zum Beleg */
export async function weitereDateienUebernehmen(tx: Tx, vonId: string, nach: { id: string; sha256: string }): Promise<void> {
  await eintragen(tx, nach, await tx.select().from(dateien).where(eq(dateien.documentId, vonId)));
  await originaleKopieren(tx, await tx.select().from(seiten).where(eq(seiten.documentId, vonId)), nach.id);
}

type Original = Pick<typeof seiten.$inferSelect, "quelleSha256" | "quelleFilename" | "seiten" | "ergebnis">;

/** Dieselben Originale auch an einem anderen Beleg: So bleiben sie, solange einer von beiden sie braucht */
export async function originaleKopieren(tx: Tx, originale: readonly Original[], documentId: string): Promise<void> {
  if (originale.length === 0) return;
  await tx.insert(seiten).values(
    originale.map(({ quelleSha256, quelleFilename, seiten: blaetter, ergebnis }) => ({
      documentId,
      quelleSha256,
      quelleFilename,
      seiten: blaetter,
      ergebnis,
    })),
  );
}

/** Speichert das TIFF, aus dem OpenBuch das PDF `ergebnis` gemacht hat, als Original am Beleg */
export async function originalMerken(tx: Tx, documentId: string, original: TiffOriginal, ergebnis: string): Promise<void> {
  const quelleSha256 = await storeFile(original.bytes, tx);
  const alle = Array.from({ length: original.seiten }, (_, i) => ({ seite: i + 1, drehung: 0 as const }));
  await originaleKopieren(tx, [{ quelleSha256, quelleFilename: gekuerzterDateiname(original.filename) || "Beleg.tif", seiten: alle, ergebnis }], documentId);
}

/**
 * Nicht stornierter Beleg, an dem eine Datei schon hängt oder aus deren Seiten er entstand: Sie kommt beim nächsten Upload
 * nicht noch einmal dazu
 */
export async function belegMitWeitererDatei(tx: Tx, sha256: string): Promise<string | null> {
  const { documents, documentCancellations: storno } = schema;
  const nichtStorniert = notExists(tx.select({ id: storno.id }).from(storno).where(eq(storno.documentId, documents.id)));
  const [datei] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(
      and(
        nichtStorniert,
        or(
          exists(
            tx
              .select({ id: dateien.id })
              .from(dateien)
              .where(and(eq(dateien.documentId, documents.id), eq(dateien.sha256, sha256))),
          ),
          exists(
            tx
              .select({ id: seiten.id })
              .from(seiten)
              .where(and(eq(seiten.documentId, documents.id), eq(seiten.quelleSha256, sha256))),
          ),
        ),
      ),
    )
    .orderBy(asc(documents.uploadedAt))
    .limit(1);
  return datei?.id ?? null;
}

/** Prüfsummen der weiteren Dateien und Originale, zum Aufräumen nach dem Löschen des Belegs */
export async function dateienDesBelegs(tx: Tx, documentId: string): Promise<string[]> {
  const [weitere, originale] = await Promise.all([
    tx.select({ sha256: dateien.sha256 }).from(dateien).where(eq(dateien.documentId, documentId)),
    tx.select({ sha256: seiten.quelleSha256 }).from(seiten).where(eq(seiten.documentId, documentId)),
  ]);
  return [...weitere, ...originale].map((d) => d.sha256);
}
