import { useMemo } from "react";
import type { Detail } from "../../routes/_app/-bank-daten.ts";
import { useRecht } from "./use-recht.tsx";

/** Der gewählte Umsatz ohne Vorschläge aus Dauerbelegen, wenn das Recht „Belege buchen“ fehlt: Sie buchen den Beleg gleich mit */
export function useUmsatzDetail(detail: Detail | null): Detail | null {
  const bucht = useRecht("buchen");
  return useMemo(() => (bucht || !detail ? detail : { ...detail, dauerbelege: [] }), [bucht, detail]);
}
