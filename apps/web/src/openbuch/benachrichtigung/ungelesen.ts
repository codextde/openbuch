import { useSyncExternalStore } from "react";

/** Zahl an der Glocke; die Seite der Benachrichtigungen ändert sie, ohne dass das Layout neu lädt */
const zustand = { anzahl: 0, hoerer: new Set<() => void>() };

export function setzeUngelesen(anzahl: number) {
  if (zustand.anzahl === anzahl) return;
  zustand.anzahl = anzahl;
  for (const melde of zustand.hoerer) melde();
}

const abonniere = (melde: () => void) => {
  zustand.hoerer.add(melde);
  return () => zustand.hoerer.delete(melde);
};

export const useUngelesen = () =>
  useSyncExternalStore(
    abonniere,
    () => zustand.anzahl,
    () => 0,
  );
