import { useEffect, useMemo, useState } from "react";
import type { PaletteSection } from "../../lib/befehlspalette.ts";
import { type HilfeSeite, hilfeGruppe, nenntSeite } from "./suche.ts";

const KEINE: readonly HilfeSeite[] = [];

/** Hilfeseiten zur Eingabe der Schnellsuche. Die Liste lädt der Browser erst beim ersten Öffnen und behält sie; ohne sie fehlt nur die Gruppe */
export function useHilfeGruppe(offen: boolean, eingabe: string, appSeiten: readonly { label: string }[]): PaletteSection | null {
  const [seiten, setSeiten] = useState(KEINE);
  const fehlt = offen && seiten === KEINE;
  useEffect(() => {
    if (!fehlt) return;
    const abbruch = new AbortController();
    fetch("/hilfe/seiten.json", { signal: abbruch.signal })
      .then((antwort) => (antwort.ok ? (antwort.json() as Promise<HilfeSeite[]>) : KEINE))
      .then(setSeiten)
      .catch(() => {});
    return () => abbruch.abort();
  }, [fehlt]);
  return useMemo(() => (nenntSeite(appSeiten, eingabe) ? null : hilfeGruppe(seiten, eingabe)), [seiten, eingabe, appSeiten]);
}
