import type { ERechnungGelesen, SeiteAusQuelle } from "@haben/dokumente";
import type { AmtlicherBefund } from "@haben/dokumente/amtliche-regeln";
import { DocumentError } from "../document-error.ts";
import { type Auftragsquelle, seitenSchlange } from "../../../seiten-schlange.ts";
import { VoruebergehenderFehler } from "./voruebergehend.ts";

const DAUER_MS = 60_000;
/** Die amtlichen Regeln brauchen für 500 Positionen rund 15 Sekunden */
const REGELN_DAUER_MS = 30_000;
/** Ansicht und eigene Prüfung einer Rechnung mit 10.000 Positionen dauern rund fünf Sekunden */
const LESEN_DAUER_MS = 15_000;
const WARTENDE_HOECHSTENS = 8;

const fehler = (meldung: string, voruebergehend: boolean) => (voruebergehend ? new VoruebergehenderFehler(meldung) : new DocumentError(meldung));
const warteschlange = (hoechstens: number, dauer: number) => seitenSchlange(hoechstens, dauer, fehler);

const einreihen = warteschlange(WARTENDE_HOECHSTENS, DAUER_MS);
// Eigene Schlangen: Eine lange Rechnung hält weder eine Vorschau noch das Öffnen anderer Rechnungen länger auf
const lesenEinreihen = warteschlange(Number.POSITIVE_INFINITY, LESEN_DAUER_MS);
const regelnEinreihen = warteschlange(Number.POSITIVE_INFINITY, REGELN_DAUER_MS);

/** Ein PDF aus Seiten mehrerer PDFs und Bilder, in der angegebenen Reihenfolge */
export const seitenAlsPdf = (quellen: Auftragsquelle[], seiten: SeiteAusQuelle[]) => einreihen({ aktion: "zusammenstellen", quellen, seiten });

/** Alle Seiten eines TIFF als PDF und wie viele es sind: Ein TIFF von außen liest nur dieser Prozess, nie die App */
export async function tiffUmwandeln(bytes: Uint8Array): Promise<{ pdf: Uint8Array; seiten: number }> {
  const antwort = await einreihen({ aktion: "tiff", bytes: Buffer.from(bytes).toString("base64") });
  const { pdf, seiten }: { pdf: string; seiten: number } = JSON.parse(new TextDecoder().decode(antwort));
  return { pdf: new Uint8Array(Buffer.from(pdf, "base64")), seiten };
}

/** Ein Bild als JPEG, die längste Seite höchstens `kante` Pixel; auch für HEIC-Fotos, die Browser außer Safari nicht zeigen */
export const bildAlsJpeg = (bytes: Uint8Array, kante: number) => einreihen({ aktion: "bild", bytes: Buffer.from(bytes).toString("base64"), kante });

/** Ansicht und Befunde der eigenen Prüfung; wirft, wenn die Datei zu umfangreich ist */
export const leseERechnung = async (xml: string): Promise<ERechnungGelesen> =>
  JSON.parse(new TextDecoder().decode(await lesenEinreihen({ aktion: "lesen", xml })));

/** Befunde der amtlichen Regeln für E-Rechnungen; null, wenn es für das Format keine gibt */
export const amtlicheBefunde = async (xml: string): Promise<AmtlicherBefund[] | null> =>
  JSON.parse(new TextDecoder().decode(await regelnEinreihen({ aktion: "regeln", xml })));
