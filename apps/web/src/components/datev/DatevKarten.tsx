import type { ComponentProps } from "react";
import { DatevCard } from "../DatevCard.tsx";
import { ExporteHinweis } from "../ExportKarten.tsx";
import { DatevAnpassungCard } from "./DatevAnpassungCard.tsx";
import { DatevVorschlagCard } from "./DatevVorschlagCard.tsx";

/** Exporte für einen Zeitraum und alles für DATEV unter Einstellungen › Export */
export function DatevKarten({
  archivJahre,
  anpassung,
  ...stapel
}: ComponentProps<typeof DatevCard> & ComponentProps<typeof DatevAnpassungCard> & { archivJahre: number[] }) {
  return (
    <>
      <ExporteHinweis />
      <DatevCard {...stapel} />
      <DatevAnpassungCard anpassung={anpassung} />
      <DatevVorschlagCard years={archivJahre} aktuellesJahr={stapel.numbers.aktuellesJahr} />
    </>
  );
}
