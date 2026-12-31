import { useEffect } from "react";
import { istAnteil } from "../../routes/_app/belege/-beleg-positionen.ts";
import { steuerSaetze } from "../../routes/_app/belege/-beleg-wort.ts";
import type { DocumentFormState } from "../../routes/_app/belege/-beleg-zustand.ts";

/** Meldet der Vorschau, für welche Sätze und Positionen das Formular gerade Felder hat; ein Wort daraus passt nur dorthin */
export function useWortziele(f: DocumentFormState, onSaetze: (saetze: number[]) => void, onPositionen?: (schluessel: number[]) => void) {
  // Als Text, damit der Effekt nur bei einer echten Änderung läuft: Die Listen werden bei jedem Rendern neu gebaut
  const saetze = steuerSaetze(f).join(",");
  const positionen = f.positionen
    .filter((p) => !istAnteil(p))
    .map((p) => p.key)
    .join(",");
  useEffect(() => onSaetze(zahlen(saetze)), [saetze, onSaetze]);
  useEffect(() => onPositionen?.(zahlen(positionen)), [positionen, onPositionen]);
}

const zahlen = (text: string) => (text ? text.split(",").map(Number) : []);
