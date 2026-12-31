import { istTiff } from "@haben/dokumente";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { SEITEN_HOECHSTENS } from "../../../../lib/belegseiten.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { belegDateien as dateien, type Belegseite, belegSeiten as originale } from "../../../db/openbuch/belege.ts";
import { texterkennung } from "../../../db/openbuch/texterkennung.ts";
import { klartextPfad, loadFile, sha256Of, sniff, storeFile } from "../../../storage.ts";
import { lockFilesFirst, removeFiles } from "../../../datei-entfernen.ts";
import { texterkennungAnstossen, textebeneNachUpload } from "../../textebene/index.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { belegVersion } from "../beleg-version.ts";
import { lockOpen } from "../beleg-speichern.ts";
import { MAX_DOCUMENT_SIZE } from "../belegdatei.ts";
import { dateiSeiten } from "../belegseiten.ts";
import { DocumentError } from "../document-error.ts";
import { insertDocumentIn, type UploadOptions } from "../beleg-anlegen.ts";
import { deliverSoon } from "../../ablage/index.ts";
import { nachAnlegen } from "../documents.ts";
import { seitenAlsPdf } from "./seiten-prozess.ts";
import type { Auftragsquelle } from "../../../seiten-schlange.ts";
import { originaleKopieren } from "./weitere-dateien.ts";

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
/** Zusammen je Auftrag, damit weder die App noch ihr Prozess für die Seiten viel Speicher braucht */
const QUELLEN_HOECHSTENS = 3 * MAX_DOCUMENT_SIZE;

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
  const alle = [{ id: "beleg", sha256: doc.sha256, filename: doc.filename, mimeType: doc.mimeType, size: doc.size }, ...weitere];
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

/** Der Prozess liest die Datei selbst; nur eine verschlüsselte bekommt er mitgeschickt */
async function auftragsquelle({ sha256, mimeType }: Quelle): Promise<Auftragsquelle> {
  const art = mimeType === "application/pdf" ? "pdf" : "bild";
  const pfad = klartextPfad(sha256);
  return pfad ? { art, pfad } : { art, bytes: Buffer.from(await loadFile(sha256)).toString("base64") };
}

/** Je Gruppe das neue PDF, nur aus den Dateien, die sie braucht */
async function pdfDerGruppe(gruppe: Gruppe, quellen: readonly Quelle[]): Promise<Uint8Array> {
  const genutzt = quellen.filter((q) => gruppe.some((blatt) => blatt.quelle === q.id));
  const auftrag: Auftragsquelle[] = [];
  for (const quelle of genutzt) auftrag.push(await auftragsquelle(quelle));
  const pdf = await seitenAlsPdf(
    auftrag,
    gruppe.map(({ quelle, seite, drehung }) => ({ quelle: genutzt.findIndex((q) => q.id === quelle), seite, drehung })),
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
  if (quellen.filter((q) => alle.some((blatt) => blatt.quelle === q.id)).reduce((summe, q) => summe + q.size, 0) > QUELLEN_HOECHSTENS)
    throw new DocumentError("Die Dateien sind zusammen größer als 60 MB. Lass große Dateien als weitere Dateien am Beleg, statt ihre Seiten zu übernehmen.");
  const name = ohneEndung(quellen[0]?.filename ?? "Beleg").slice(0, 180);
  const teile: Teil[] = [];
  for (const [i, gruppe] of gruppen.entries()) {
    teile.push({ gruppe, bytes: await pdfDerGruppe(gruppe, quellen), filename: i === 0 ? `${name}.pdf` : `${name} (${i + 1}).pdf` });
    if (teile.reduce((summe, teil) => summe + teil.bytes.byteLength, 0) > QUELLEN_HOECHSTENS)
      throw new DocumentError("Die neuen Belege wären zusammen größer als 60 MB. Teile die Seiten in mehreren Schritten auf.");
  }
  const [eigener, ...uebrige] = teile;
  // Alles oder nichts: Bricht das Aufteilen ab, ist der Beleg, wie er war, und keine Seite fehlt
  const { neue, zwischenstand } = await withActor(actor, async (tx) => {
    await lockFilesFirst(
      tx,
      teile.map((teil) => ({ sha256: sha256Of(teil.bytes) })),
    );
    for (const teil of teile) await storeFile(teil.bytes, tx);
    const bisherige = await tx.select().from(originale).where(eq(originale.documentId, id));
    await belegdateiErsetzen(tx, { id, version, quellen, bisherige }, eigener!);
    const angelegt: Neu[] = [];
    for (const teil of uebrige) {
      const neu = await insertDocumentIn(tx, { bytes: teil.bytes, filename: teil.filename, mimeType: "application/pdf", note: "", reference: null }, null);
      if (neu.duplicate) throw new DocumentError(`Aus den Seiten von „${teil.filename}“ gibt es schon einen eigenen Beleg.`);
      const genutzt = quellen.filter((q) => teil.gruppe.some((blatt) => blatt.quelle === q.id));
      await originaleKopieren(tx, herkunft(genutzt, bisherige, teil), neu.id);
      angelegt.push({ neu, teil });
    }
    // Ein früher zusammengestelltes PDF braucht niemand mehr, dessen Uploads stehen am Beleg
    return { neue: angelegt, zwischenstand: quellen.filter((q) => bisherige.some((o) => o.ergebnis === q.sha256)).map((q) => q.sha256) };
  });
  await removeFiles(zwischenstand);
  await textebeneNachUpload({ quelle: "beleg", id }, eigener!.bytes);
  texterkennungAnstossen();
  for (const { neu, teil } of neue) await nachAnlegen(actor, neu, teil, optionen);
  if (neue.length > 0) deliverSoon();
  return neue.map(({ neu }) => neu.id);
}

/** Ein Beleg nach dem Aufteilen: seine Seiten und das PDF daraus */
interface Teil {
  gruppe: Gruppe;
  bytes: Uint8Array;
  filename: string;
}
type Neu = { neu: Extract<Awaited<ReturnType<typeof insertDocumentIn>>, { duplicate: false }>; teil: Teil };
type Original = typeof originale.$inferSelect;

/**
 * Woraus eine Datei entsteht, je Original einmal. Ein selbst zusammengestelltes PDF ist keines: Für dieses stehen die Uploads,
 * aus denen es entstand, denn das PDF selbst räumt OpenBuch weg, sobald kein Beleg es mehr nutzt.
 */
function herkunft(quellen: readonly Quelle[], bisherige: readonly Original[], { gruppe, bytes }: Teil) {
  const ergebnis = sha256Of(bytes);
  const zeilen = quellen.flatMap((q) => {
    const eigene = bisherige.filter((o) => o.ergebnis === q.sha256);
    if (eigene.length === 0) return [{ quelleSha256: q.sha256, quelleFilename: q.filename, seiten: seitenAus(gruppe, q.id), ergebnis }];
    return eigene.map(({ quelleSha256, quelleFilename, seiten }) => ({ quelleSha256, quelleFilename, seiten, ergebnis }));
  });
  return [...new Map(zeilen.map((zeile) => [zeile.quelleSha256, zeile])).values()];
}

/** Neue Datei am Beleg, die bisherigen als Originale; seine Angaben bleiben, wie sie sind */
async function belegdateiErsetzen(
  tx: Tx,
  { id, version, quellen, bisherige }: { id: string; version: string; quellen: Quelle[]; bisherige: readonly Original[] },
  teil: Teil,
): Promise<void> {
  const doc = await lockOpen(tx, id, version);
  const hindernis = seitenHindernis(doc);
  if (hindernis) throw new DocumentError(hindernis);
  const weitere = quellen.filter((q) => q.id !== "beleg").map((q) => q.id);
  const entfernt =
    weitere.length > 0
      ? await tx
          .delete(dateien)
          .where(and(eq(dateien.documentId, id), inArray(dateien.id, weitere)))
          .returning({ id: dateien.id })
      : [];
  if (entfernt.length !== weitere.length) throw new DocumentError("Die Dateien des Belegs haben sich geändert. Lade die Seite neu.");
  // Auch eine Quelle, von der keine Seite übrig ist, bleibt als Original am Beleg
  await tx.delete(originale).where(eq(originale.documentId, id));
  await originaleKopieren(tx, herkunft(quellen, bisherige, teil), id);
  await tx
    .update(schema.documents)
    .set({ sha256: sha256Of(teil.bytes), filename: teil.filename, mimeType: "application/pdf", size: teil.bytes.byteLength, updatedAt: new Date() })
    .where(eq(schema.documents.id, id));
  // Gehört zur alten Datei; die neue lesen textebeneNachUpload und die Texterkennung, mit deren Eintrag auch die erkannten Seiten gehen
  await tx.delete(schema.fileTexts).where(eq(schema.fileTexts.documentId, id));
  await tx.delete(texterkennung).where(eq(texterkennung.documentId, id));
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
  return { bytes, filename: zeile.quelleFilename, mimeType: sniff(bytes)?.mimeType ?? (istTiff(bytes) ? "image/tiff" : "application/octet-stream") };
}
