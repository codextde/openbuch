import { type AnhangMime, istAnhangMime, ohneAnhangEndung } from "@haben/core";
import type { SupportingDocument } from "@haben/dokumente";
import type { Tx } from "../../db/index.ts";
import { loadFile } from "../../storage.ts";
import { listInvoiceAttachments } from "./attachments.ts";
import { eRechnungZuGross } from "./e-rechnung-groesse.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Invoice } from "./invoices.ts";
import { bescheinigungenZurRechnung } from "./openbuch/freistellung-beilegen.ts";

/*
 * Anhänge in die E-Rechnung (#1279): Ist der Schalter am Entwurf an, kommen beim Festschreiben die Anhänge der Rechnung
 * samt Stundennachweis und Freistellungsbescheinigung als rechnungsbegründende Unterlagen (BG-24) ins XML, vor dem Versiegeln. Aus bleibt das XML, wie
 * es ohne Anhänge wäre (Tristan in #1279, 03.12.2026).
 */

type Beleg = Pick<Invoice, "id" | "kind" | "issueDate" | "dueDate">;
type Unterlage = { filename: string; mimeCode: AnhangMime; size: number; laden: () => Promise<Uint8Array> };

/** Anhänge, wie sie nach dem Festschreiben an der Rechnung hängen: mit den Freistellungsbescheinigungen vom Rechnungstag und zur Fälligkeit (§ 48b EStG) */
async function anhaengeNachFestschreiben(tx: Tx, invoice: Beleg) {
  const [anhaenge, bescheinigungen] = [await listInvoiceAttachments(invoice.id, tx), await bescheinigungenZurRechnung(tx, invoice)];
  if (!bescheinigungen) return anhaenge;
  const { gueltig, andere } = bescheinigungen;
  const bleiben = anhaenge.filter((a) => !andere.includes(a.sha256));
  const neu = gueltig.filter((f) => !bleiben.some((a) => a.sha256 === f.sha256));
  return [...bleiben, ...neu.map((f) => ({ ...f, mimeType: "application/pdf" }))];
}

/**
 * Die Unterlagen in der Reihenfolge am Beleg, der Stundennachweis zuletzt; Kennung „Anlage 1“, „Anlage 2“ … (BT-122),
 * Beschreibung der Dateiname ohne Endung. Zwei Anhänge können gleich heißen; im XML muss der Dateiname eindeutig sein
 * (XRechnung BR-DE-22), dann bekommt der zweite „ (2)“ vor der Endung.
 */
export async function eRechnungUnterlagen(tx: Tx, invoice: Beleg, nachweis: { filename: string; pdf: Uint8Array } | null): Promise<SupportingDocument[]> {
  const unterlagen: Unterlage[] = (await anhaengeNachFestschreiben(tx, invoice)).map(({ filename, mimeType, size, sha256 }) => {
    if (!istAnhangMime(mimeType)) throw new InvoiceError(`${filename}: Dieser Dateityp geht nicht in eine E-Rechnung.`);
    return { filename, mimeCode: mimeType, size, laden: () => loadFile(sha256) };
  });
  if (nachweis) unterlagen.push({ filename: nachweis.filename, mimeCode: "application/pdf", size: nachweis.pdf.byteLength, laden: async () => nachweis.pdf });
  // Schon die Anhänge allein zu groß: ablehnen, bevor bis zu zehn Dateien zu 20 MB in den Speicher kommen
  const base64 = Math.ceil(unterlagen.reduce((sum, u) => sum + u.size, 0) / 3) * 4;
  const vorab = eRechnungZuGross(base64);
  if (vorab) throw new InvoiceError(vorab);
  const vergeben = new Set<string>();
  const fertig: SupportingDocument[] = [];
  for (const { filename, mimeCode, laden } of unterlagen) {
    const eindeutig = eindeutigerName(filename, vergeben);
    vergeben.add(eindeutig);
    fertig.push({ id: `Anlage ${fertig.length + 1}`, description: ohneAnhangEndung(filename), filename: eindeutig, mimeCode, content: await laden() });
  }
  return fertig;
}

function eindeutigerName(filename: string, vergeben: ReadonlySet<string>): string {
  if (!vergeben.has(filename)) return filename;
  const punkt = filename.lastIndexOf(".");
  const [stamm, endung] = punkt > 0 ? [filename.slice(0, punkt), filename.slice(punkt)] : [filename, ""];
  for (let n = 2; ; n++) {
    const name = `${stamm} (${n})${endung}`;
    if (!vergeben.has(name)) return name;
  }
}
