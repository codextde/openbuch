import type { ComponentProps } from "react";
import { AbbuchungsreiheAmUmsatz } from "../../components/Abbuchungsreihe.tsx";
import { RueckfragenKarte } from "./RueckfragenKarte.tsx";

/** Unten im Panel „Zuordnung“: die Reihe gleicher Abbuchungen und die Rückfragen zum Umsatz */
export function UmsatzFuss({ id, reihe }: { id: string; reihe: ComponentProps<typeof AbbuchungsreiheAmUmsatz>["reihe"] }) {
  return (
    <>
      <AbbuchungsreiheAmUmsatz key={id} reihe={reihe} />
      <RueckfragenKarte bezug={{ art: "umsatz", id }} className="stack rueckfragen-panel" />
    </>
  );
}
