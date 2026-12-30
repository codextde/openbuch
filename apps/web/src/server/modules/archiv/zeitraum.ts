import { type Zeitraum, zeitraumImDateinamen } from "@haben/core";
import { companyFilename } from "@haben/dokumente";
import type { ExportAbfrage, ExportArt } from "../../../lib/export-auswahl.ts";
import { today } from "../../today.ts";
import { UserError } from "../../errors.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type ArchiveFile, toReadableStream, zipArchive } from "./export-zip.ts";
import { bankZeitraumDateien } from "./zeitraum-bank.ts";
import { kontaktkontenCsv, kontenblaetterCsv } from "./zeitraum-konten.ts";
import { belegeCsv, rechnungenCsv, rechnungenUndBelegeDateien } from "./zeitraum-listen.ts";
import { pruefungZip } from "./zeitraum-pruefung.ts";

/* Downloads der Seite „Exporte“ mit einem gemeinsamen Zeitraum */

export type ZeitraumExport = { fehler: string } | { csv: string; filename: string } | { strom: ReadableStream<Uint8Array>; filename: string };

async function* nacheinander(dateien: readonly ArchiveFile[]) {
  yield* dateien;
}

const NAMEN: Record<ExportArt, string> = {
  bankumsaetze: "Bankumsätze",
  rechnungen: "Rechnungsliste",
  belege: "Belegliste",
  dateien: "Rechnungen-und-Belege",
  kontenblaetter: "Kontenblätter",
  kontaktkonten: "Kunden-und-Lieferantenkonten",
  pruefung: "Betriebsprüfung",
};

export async function zeitraumExport(art: ExportArt, abfrage: ExportAbfrage, now = new Date(), sicht = sichtDerAnfrage()): Promise<ZeitraumExport> {
  const z: Zeitraum = { von: abfrage.von, bis: abfrage.bis };
  const { name: firma } = await loadCompany();
  const filename = (endung: "csv" | "zip") => companyFilename(`${NAMEN[art]}-${zeitraumImDateinamen(z)}`, firma, endung);
  const packen = (dateien: AsyncIterable<ArchiveFile>) => ({
    strom: toReadableStream(zipArchive(dateien, now, { pruefsummen: false })),
    filename: filename("zip"),
  });
  const nach = abfrage.nach ?? "beleg";
  switch (art) {
    case "bankumsaetze": {
      const dateien = await bankZeitraumDateien(z, abfrage.offene === "1");
      return dateien.length > 0
        ? packen(nacheinander(dateien))
        : {
            fehler: abfrage.offene
              ? "In diesem Zeitraum sind alle Bankumsätze zugeordnet."
              : "In diesem Zeitraum gibt es keine Bankumsätze auf Geschäftskonten.",
          };
    }
    case "rechnungen":
      return { csv: await rechnungenCsv(z, nach, today(now)), filename: filename("csv") };
    case "belege":
      return { csv: await belegeCsv(z, nach), filename: filename("csv") };
    case "dateien": {
      const dateien = await rechnungenUndBelegeDateien(z, nach, today(now));
      return dateien ? packen(dateien) : { fehler: "In diesem Zeitraum gibt es keine Rechnungen und Belege." };
    }
    case "kontenblaetter":
    case "kontaktkonten":
      try {
        return { csv: art === "kontenblaetter" ? await kontenblaetterCsv(z) : await kontaktkontenCsv(z), filename: filename("csv") };
      } catch (error) {
        if (error instanceof UserError) return { fehler: error.message };
        throw error;
      }
    case "pruefung": {
      const optionen = { dateien: abfrage.dateien === "1", anlagen: abfrage.anlagen === "1", protokoll: abfrage.protokoll === "1" };
      const strom = await pruefungZip(z, optionen, now, sicht);
      return { strom: toReadableStream(strom), filename: filename("zip") };
    }
  }
}
