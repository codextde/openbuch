import { fileURLToPath } from "node:url";
import type { ERechnungGelesen, SeiteAusQuelle } from "@haben/dokumente";
import type { AmtlicherBefund } from "@haben/dokumente/amtliche-regeln";
import { dateiProzess } from "../../../datei-prozess.ts";
import { env } from "../../../env.ts";
import { DocumentError } from "../document-error.ts";
import type { Auftragsquelle, SeitenAuftrag } from "./seiten-worker.ts";

const DAUER_MS = 60_000;
/** Die amtlichen Regeln brauchen für 500 Positionen rund 15 Sekunden */
const REGELN_DAUER_MS = 30_000;
/** Ansicht und eigene Prüfung einer Rechnung mit 10.000 Positionen dauern rund fünf Sekunden */
const LESEN_DAUER_MS = 15_000;
const SPEICHER = 1024 * 1024 * 1024;
const WARTENDE_HOECHSTENS = 8;
const workerQuelle = fileURLToPath(new URL("./seiten-worker.ts", import.meta.url));

async function starte(auftrag: SeitenAuftrag, dauer: number): Promise<Uint8Array> {
  const antwort = await dateiProzess<{ datei: string }>(env().SEITEN_WORKER_PATH ?? workerQuelle, auftrag, dauer, SPEICHER);
  if ("fehler" in antwort) throw new DocumentError(antwort.fehler);
  return new Uint8Array(Buffer.from(antwort.datei, "base64"));
}

/** Immer nur ein Prozess je Schlange: Große Fotos brauchen viel Speicher */
function warteschlange(hoechstens: number, dauer: number) {
  const schlange = { ende: Promise.resolve(), anzahl: 0 };
  return (auftrag: SeitenAuftrag): Promise<Uint8Array> => {
    if (schlange.anzahl >= hoechstens) return Promise.reject(new DocumentError("Gerade werden viele Dateien verarbeitet. Versuch es gleich noch einmal."));
    schlange.anzahl++;
    const ergebnis = schlange.ende.then(() => starte(auftrag, dauer));
    schlange.ende = ergebnis.then(
      () => undefined,
      () => undefined,
    );
    return ergebnis.finally(() => schlange.anzahl--);
  };
}

const einreihen = warteschlange(WARTENDE_HOECHSTENS, DAUER_MS);
// Eigene Schlangen: Eine lange Rechnung hält weder eine Vorschau noch das Öffnen anderer Rechnungen länger auf
const lesenEinreihen = warteschlange(Number.POSITIVE_INFINITY, LESEN_DAUER_MS);
const regelnEinreihen = warteschlange(Number.POSITIVE_INFINITY, REGELN_DAUER_MS);

/** Ein PDF aus Seiten mehrerer PDFs und Bilder, in der angegebenen Reihenfolge */
export const seitenAlsPdf = (quellen: Auftragsquelle[], seiten: SeiteAusQuelle[]) => einreihen({ aktion: "zusammenstellen", quellen, seiten });

/** Alle Seiten eines TIFF als PDF */
export const tiffUmwandeln = (bytes: Uint8Array) => einreihen({ aktion: "tiff", bytes: Buffer.from(bytes).toString("base64") });

/** Ein Bild als JPEG, die längste Seite höchstens `kante` Pixel; auch für HEIC-Fotos, die Browser außer Safari nicht zeigen */
export const bildAlsJpeg = (bytes: Uint8Array, kante: number) => einreihen({ aktion: "bild", bytes: Buffer.from(bytes).toString("base64"), kante });

/** Ansicht und Befunde der eigenen Prüfung; wirft, wenn die Datei zu umfangreich ist */
export const leseERechnung = async (xml: string): Promise<ERechnungGelesen> =>
  JSON.parse(new TextDecoder().decode(await lesenEinreihen({ aktion: "lesen", xml })));

/** Befunde der amtlichen Regeln für E-Rechnungen; null, wenn es für das Format keine gibt */
export const amtlicheBefunde = async (xml: string): Promise<AmtlicherBefund[] | null> =>
  JSON.parse(new TextDecoder().decode(await regelnEinreihen({ aktion: "regeln", xml })));
