import { CONTACT_FIELDS, KONTAKT_SPALTEN } from "@haben/import";
import { csv } from "../archiv/index.ts";
import { exportZeilen, kontakteFuerExport } from "../stammdaten/index.ts";

const kopf = KONTAKT_SPALTEN.map((key) => CONTACT_FIELDS.find((feld) => feld.key === key)!.label);

/** CSV der Kontakte (alle ohne `ids`) für Tabellenprogramme und den CSV-Import */
export async function kontakteAlsCsv(ids: readonly string[] | null): Promise<Uint8Array> {
  const zeilen = (await kontakteFuerExport(ids)).flatMap(exportZeilen);
  return csv(
    kopf,
    zeilen.map((zeile) => KONTAKT_SPALTEN.map((key) => zeile[key])),
  );
}
