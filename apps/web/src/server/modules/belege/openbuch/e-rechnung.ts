import {
  type Befund,
  eRechnungAnhaenge,
  eRechnungAnsicht,
  type ERechnungAnsicht,
  pruefeERechnung,
  PRUEFUNG_FASSUNG,
  readEInvoice,
  readEInvoiceXml,
} from "@haben/dokumente";
import { and, desc, eq } from "drizzle-orm";
import { isReadOnly, withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { eRechnungPruefungen } from "../../../db/openbuch/belege.ts";
import { loadFile } from "../../../storage.ts";
import { istERechnung } from "../auslesung-merker.ts";
import { pdfTextLines } from "../pdf-text.ts";
import { pdfAbweichungen } from "./e-rechnung-pdf-abgleich.ts";

/*
 * E-Rechnung am Beleg: lesbare Ansicht, Prüfung nach EN 16931 und XRechnung und die Dateien darin. Geprüft wird beim ersten
 * Öffnen; das Ergebnis steht je Datei und Fassung der Regeln fest, damit man später sieht, was man wusste, als man buchte.
 */

const PRUEFUNG_ACTOR = "system:e-rechnung";

type Datei = Pick<typeof schema.documents.$inferSelect, "id" | "sha256" | "mimeType" | "filename">;

export interface ERechnungAmBeleg {
  quelle: "zugferd" | "xrechnung";
  /** null, wenn sich die Datei nicht lesen lässt; warum, steht in den Befunden */
  ansicht: ERechnungAnsicht | null;
  befunde: Befund[];
}

/** Die Rechnungsdaten aus der Datei; ein PDF ohne eingebettetes XML ergibt null */
export async function eRechnungXml(doc: Datei): Promise<{ xml: string; quelle: "zugferd" | "xrechnung" } | null> {
  if (doc.mimeType !== "application/xml" && doc.mimeType !== "application/pdf") return null;
  const gelesen = await readEInvoiceXml({ bytes: await loadFile(doc.sha256), mimeType: doc.mimeType, filename: doc.filename });
  return gelesen && { xml: gelesen.xml, quelle: gelesen.source };
}

async function pruefe(doc: Datei, xml: string, quelle: "zugferd" | "xrechnung"): Promise<Befund[]> {
  const befunde = pruefeERechnung(xml);
  if (quelle !== "zugferd") return befunde;
  const bytes = await loadFile(doc.sha256);
  const rechnung = await readEInvoice({ bytes, mimeType: doc.mimeType, filename: doc.filename }).catch(() => null);
  return rechnung ? [...pdfAbweichungen(rechnung.invoice, await pdfTextLines(bytes)), ...befunde] : befunde;
}

async function befundeZu(doc: Datei, xml: string, quelle: "zugferd" | "xrechnung"): Promise<Befund[]> {
  const { documentId, pruefsumme, fassung } = eRechnungPruefungen;
  const [bekannt] = await db
    .select({ befunde: eRechnungPruefungen.befunde })
    .from(eRechnungPruefungen)
    .where(and(eq(documentId, doc.id), eq(pruefsumme, doc.sha256), eq(fassung, PRUEFUNG_FASSUNG)))
    .orderBy(desc(eRechnungPruefungen.geprueftAt))
    .limit(1);
  if (bekannt) return bekannt.befunde;
  const befunde = await pruefe(doc, xml, quelle);
  if (!isReadOnly()) {
    await withActor(PRUEFUNG_ACTOR, (tx) =>
      tx.insert(eRechnungPruefungen).values({ documentId: doc.id, pruefsumme: doc.sha256, fassung: PRUEFUNG_FASSUNG, befunde }).onConflictDoNothing(),
    );
  }
  return befunde;
}

/** null, wenn der Beleg keine E-Rechnung ist */
export async function eRechnungAmBeleg(doc: typeof schema.documents.$inferSelect): Promise<ERechnungAmBeleg | null> {
  if (!istERechnung(doc)) return null;
  const datei = await eRechnungXml(doc).catch(() => null);
  // Eine XML-Datei in unlesbarer Kodierung ist trotzdem eine kaputte E-Rechnung, ein PDF ohne XML dagegen keine
  if (!datei) return doc.mimeType === "application/xml" ? { quelle: "xrechnung", ansicht: null, befunde: pruefeERechnung("") } : null;
  const { xml, quelle } = datei;
  return { quelle, ansicht: ansichtOderNull(xml), befunde: await befundeZu(doc, xml, quelle) };
}

function ansichtOderNull(xml: string): ERechnungAnsicht | null {
  try {
    return eRechnungAnsicht(xml);
  } catch {
    return null;
  }
}

async function beleg(id: string): Promise<Datei | null> {
  const { sha256, mimeType, filename } = schema.documents;
  const [doc] = await db.select({ id: schema.documents.id, sha256, mimeType, filename }).from(schema.documents).where(eq(schema.documents.id, id));
  return doc ?? null;
}

/** Der XML-Teil allein, auch aus einem ZUGFeRD-PDF */
export async function eRechnungXmlDatei(id: string): Promise<{ xml: string; filename: string } | null> {
  const doc = await beleg(id);
  const datei = doc && (await eRechnungXml(doc).catch(() => null));
  return datei ? { xml: datei.xml, filename: `${doc.filename.replace(/\.(pdf|xml)$/i, "")}.xml` } : null;
}

/** Ein in der E-Rechnung mitgeschickter Anhang (BG-24) */
export async function eRechnungAnhang(id: string, platz: number): Promise<{ bytes: Uint8Array; filename: string; mimeType: string } | null> {
  const doc = await beleg(id);
  const datei = doc && (await eRechnungXml(doc).catch(() => null));
  const anhang = datei ? eRechnungAnhaenge(datei.xml)[platz] : undefined;
  if (!anhang?.content) return null;
  return { bytes: anhang.content, filename: anhang.filename ?? `Anhang-${platz + 1}`, mimeType: anhang.mimeType ?? "application/octet-stream" };
}
