import { fileURLToPath } from "node:url";
import type { SeiteAusQuelle } from "@haben/dokumente";
import { dateiProzess } from "./datei-prozess.ts";
import { env } from "./env.ts";

/* PDFs und Bilder von außen verarbeitet ein eigener Prozess je Auftrag (modules/belege/openbuch/seiten-worker.ts); wer ihn braucht, hat eine eigene Schlange. */

/** Eine Datei im Speicher oder, wo es nicht anders geht, ihr Inhalt in Base64 */
export type Auftragsquelle = { art: "pdf" | "bild" } & ({ pfad: string } | { bytes: string });
export type SeitenAuftrag =
  | { aktion: "zusammenstellen"; quellen: Auftragsquelle[]; seiten: SeiteAusQuelle[] }
  | { aktion: "anhaengen"; haupt: Auftragsquelle; quellen: Auftragsquelle[] }
  | { aktion: "bild"; bytes: string; kante: number }
  | { aktion: "tiff"; bytes: string }
  | { aktion: "lesen"; xml: string }
  | { aktion: "regeln"; xml: string };

const SPEICHER = 1024 * 1024 * 1024;
const workerQuelle = fileURLToPath(new URL("./modules/belege/openbuch/seiten-worker.ts", import.meta.url));

/** Immer nur ein Prozess je Schlange: Große Fotos brauchen viel Speicher. `voruebergehend` wie in datei-prozess.ts */
export function seitenSchlange(hoechstens: number, dauer: number, fehler: (meldung: string, voruebergehend: boolean) => Error) {
  const schlange = { ende: Promise.resolve(), anzahl: 0 };
  async function starte(auftrag: SeitenAuftrag): Promise<Uint8Array> {
    const antwort = await dateiProzess<{ datei: string }>(env().SEITEN_WORKER_PATH ?? workerQuelle, auftrag, dauer, SPEICHER);
    if ("fehler" in antwort) throw fehler(antwort.fehler, antwort.voruebergehend === true);
    return new Uint8Array(Buffer.from(antwort.datei, "base64"));
  }
  return (auftrag: SeitenAuftrag): Promise<Uint8Array> => {
    if (schlange.anzahl >= hoechstens) return Promise.reject(fehler("Gerade werden viele Dateien verarbeitet. Versuch es gleich noch einmal.", true));
    schlange.anzahl++;
    const ergebnis = schlange.ende.then(() => starte(auftrag));
    schlange.ende = ergebnis.then(
      () => undefined,
      () => undefined,
    );
    return ergebnis.finally(() => schlange.anzahl--);
  };
}
