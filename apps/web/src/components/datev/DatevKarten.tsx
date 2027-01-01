import type { ComponentProps } from "react";
import { DatevHinweis } from "../../openbuch/datev/DatevHinweis.tsx";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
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
  const richtetEin = useRecht("einstellungen");
  // Auch das laufende Wirtschaftsjahr, das nach seinem Ende heißt und im Archiv noch fehlt (#4421)
  const jahre = [...new Set([...stapel.years, ...archivJahre])].sort((a, b) => b - a);
  return (
    <>
      <ExporteHinweis />
      <DatevHinweis />
      <DatevCard {...stapel} />
      {richtetEin && <DatevAnpassungCard anpassung={anpassung} />}
      <DatevVorschlagCard years={jahre} aktuellesJahr={stapel.numbers.aktuellesJahr} />
    </>
  );
}
