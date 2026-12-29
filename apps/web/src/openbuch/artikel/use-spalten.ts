import { useEffect, useState } from "react";
import { ARTIKEL_SPALTEN, type ArtikelSpalte, SPALTEN_AB_WERK } from "../../lib/artikel-liste.ts";

const SCHLUESSEL = "openbuch.artikel.spalten";
const BEKANNT = ARTIKEL_SPALTEN.map(([key]) => key as string);

/** Gewählte Spalten der Artikelliste, gemerkt in diesem Browser */
export function useSpalten(): [readonly ArtikelSpalte[], (spalte: ArtikelSpalte) => void] {
  const [spalten, setSpalten] = useState<readonly ArtikelSpalte[]>(SPALTEN_AB_WERK);
  // Erst nach dem Laden: Der Server kennt die Wahl nicht
  useEffect(() => {
    try {
      const gemerkt = localStorage.getItem(SCHLUESSEL);
      if (gemerkt !== null) setSpalten(gemerkt.split(",").filter((key): key is ArtikelSpalte => BEKANNT.includes(key)));
    } catch {
      // Ohne Zugriff auf den Speicher bleiben die Spalten ab Werk
    }
  }, []);
  return [
    spalten,
    (spalte) => {
      const neu = spalten.includes(spalte) ? spalten.filter((key) => key !== spalte) : [...spalten, spalte];
      setSpalten(neu);
      try {
        localStorage.setItem(SCHLUESSEL, neu.join(","));
      } catch {
        // Ohne Zugriff auf den Speicher gilt die Wahl bis zum Neuladen
      }
    },
  ];
}
