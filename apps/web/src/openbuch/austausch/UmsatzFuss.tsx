import type { ComponentProps, ReactNode } from "react";
import { AbbuchungsreiheAmUmsatz } from "../../components/Abbuchungsreihe.tsx";
import { RueckfragenKarte } from "./RueckfragenKarte.tsx";

/** Unten im Panel „Zuordnung“: die Reihe gleicher Abbuchungen, Nachweis und Schreiben an die Bank, die Rückfragen zum Umsatz */
export function UmsatzFuss({ id, klaeren, reihe }: { id: string; klaeren: ReactNode; reihe: ComponentProps<typeof AbbuchungsreiheAmUmsatz>["reihe"] }) {
  return (
    <>
      <AbbuchungsreiheAmUmsatz key={id} reihe={reihe} />
      {klaeren}
      <RueckfragenKarte bezug={{ art: "umsatz", id }} className="stack rueckfragen-panel" />
    </>
  );
}
