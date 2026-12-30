/* Ein Auftrag je Prozess: Fremde PDFs, Bilder und E-Rechnungen verarbeitet OpenBuch außerhalb des App-Prozesses (seiten-prozess.ts). */
import { readFile } from "node:fs/promises";
import { eRechnungLesen, type SeiteAusQuelle, SeitenFehler, type Seitenquelle, seitenZusammenstellen, tiffAlsPdf, TiffFehler } from "@haben/dokumente";

declare const Bun: {
  Image: new (
    bytes: Uint8Array,
    limits: { maxPixels: number },
  ) => {
    metadata(): Promise<{ width: number; height: number }>;
    resize(width: number, height: number, options: { fit: "inside"; withoutEnlargement: boolean }): { jpeg(o: { quality: number }): Blobfaehig };
  };
};
type Blobfaehig = { bytes(): Promise<Uint8Array> };

/** Eine Datei im Speicher oder, wo es nicht anders geht, ihr Inhalt in Base64 */
export type Auftragsquelle = { art: "pdf" | "bild" } & ({ pfad: string } | { bytes: string });
export type SeitenAuftrag =
  | { aktion: "zusammenstellen"; quellen: Auftragsquelle[]; seiten: SeiteAusQuelle[] }
  | { aktion: "bild"; bytes: string; kante: number }
  | { aktion: "tiff"; bytes: string }
  | { aktion: "lesen"; xml: string }
  | { aktion: "regeln"; xml: string };

const HOECHSTENS_PIXEL = 64_000_000;
/** Längste Kante eines Fotos im PDF: bei A4 rund 300 dpi */
const KANTE = 3500;

/** Dreht Fotos nach ihren EXIF-Angaben; HEIC liest Bun nur auf macOS und Windows */
async function alsJpeg(bytes: Uint8Array, kante: number): Promise<Uint8Array> {
  try {
    return await new Bun.Image(bytes, { maxPixels: HOECHSTENS_PIXEL })
      .resize(kante, kante, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .bytes();
  } catch (error) {
    const unbekannt = (error as { code?: string }).code === "ERR_IMAGE_FORMAT_UNSUPPORTED";
    throw new SeitenFehler(
      unbekannt
        ? "Dieser Server kann das Fotoformat HEIC nicht lesen. Speichere das Foto als JPEG und lade es noch einmal hoch."
        : "Ein Bild ist beschädigt oder zu groß und lässt sich nicht übernehmen.",
    );
  }
}

async function bearbeiten(auftrag: SeitenAuftrag): Promise<Uint8Array> {
  if (auftrag.aktion === "bild") return alsJpeg(Buffer.from(auftrag.bytes, "base64"), auftrag.kante);
  if (auftrag.aktion === "tiff") return tiffAlsPdf(Buffer.from(auftrag.bytes, "base64"));
  if (auftrag.aktion === "lesen") return new TextEncoder().encode(JSON.stringify(eRechnungLesen(auftrag.xml)));
  if (auftrag.aktion === "regeln") {
    // Erst hier geladen: Die Regeln sind groß, und die übrigen Aufträge brauchen sie nicht
    const { pruefeAmtlich } = await import("@haben/dokumente/amtliche-regeln");
    return new TextEncoder().encode(JSON.stringify(await pruefeAmtlich(auftrag.xml)));
  }
  const quellen: Seitenquelle[] = [];
  for (const quelle of auftrag.quellen) {
    const roh = "pfad" in quelle ? await readFile(quelle.pfad) : Buffer.from(quelle.bytes, "base64");
    quellen.push(quelle.art === "pdf" ? { art: "pdf", bytes: roh } : { art: "jpeg", bytes: await alsJpeg(roh, KANTE) });
  }
  return seitenZusammenstellen(quellen, auftrag.seiten);
}

process.once("message", async (auftrag: SeitenAuftrag) => {
  const antwort = await bearbeiten(auftrag).then(
    (bytes) => ({ datei: Buffer.from(bytes).toString("base64") }),
    (error: unknown) => ({ fehler: error instanceof SeitenFehler || error instanceof TiffFehler ? error.message : "Die Datei ließ sich nicht verarbeiten." }),
  );
  await new Promise<void>((resolve) => process.send?.(antwort, undefined, {}, () => resolve()));
  process.disconnect?.();
  process.exit(0);
});
