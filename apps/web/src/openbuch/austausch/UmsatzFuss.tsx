import type { ComponentProps } from "react";
import { AbbuchungsreiheAmUmsatz } from "../../components/Abbuchungsreihe.tsx";
import { ZahlungKlaeren } from "../bank/ZahlungKlaeren.tsx";
import { RueckfragenKarte } from "./RueckfragenKarte.tsx";

/** Unten im Panel „Zuordnung“: die Reihe gleicher Abbuchungen, Nachweis und Schreiben an die Bank, die Rückfragen zum Umsatz */
export function UmsatzFuss({
  id,
  abgang,
  laedt,
  reihe,
}: {
  id: string;
  abgang: boolean;
  laedt: boolean;
  reihe: ComponentProps<typeof AbbuchungsreiheAmUmsatz>["reihe"];
}) {
  return (
    <>
      <AbbuchungsreiheAmUmsatz key={id} reihe={reihe} />
      <ZahlungKlaeren key={`klaeren-${id}`} id={id} abgang={abgang} laedt={laedt} />
      <RueckfragenKarte bezug={{ art: "umsatz", id }} className="stack rueckfragen-panel" />
    </>
  );
}
