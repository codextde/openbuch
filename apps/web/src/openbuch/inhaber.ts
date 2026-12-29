import { createContext, useContext } from "react";

/** Ob der Zugang Kontakte pflegen darf, aus routes/_app.tsx: Aufgaben, Kommentare und Zeitleiste sehen nur Inhaber. Der Server prüft unabhängig davon */
export const InhaberKontext = createContext(false);
export const useInhaber = (): boolean => useContext(InhaberKontext);
