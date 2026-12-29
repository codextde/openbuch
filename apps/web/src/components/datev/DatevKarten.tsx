import type { ComponentProps } from "react";
import { DatevCard } from "../DatevCard.tsx";
import { DatevAnpassungCard } from "./DatevAnpassungCard.tsx";
import { DatevVorschlagCard } from "./DatevVorschlagCard.tsx";

/** Alles für DATEV unter Einstellungen › Export */
export function DatevKarten({
  archivJahre,
  anpassung,
  ...stapel
}: ComponentProps<typeof DatevCard> & ComponentProps<typeof DatevAnpassungCard> & { archivJahre: number[] }) {
  return (
    <>
      <DatevCard {...stapel} />
      <DatevAnpassungCard anpassung={anpassung} />
      <DatevVorschlagCard years={archivJahre} aktuellesJahr={stapel.numbers.aktuellesJahr} />
    </>
  );
}
