import { createContext } from "react";

/**
 * Anfang der Adressen der Firma („/f/muster“) für Bausteine, die überall stehen. Die Wurzel setzt ihn; pfad.ts selbst brächte den
 * Rahmen der Anfrage vom Server mit.
 */
export const FirmenPfad = createContext("");
