import { firmenPfad } from "../firmen/pfad.ts";
import type { Besitzer } from "./einstellung.ts";

/** Wem ein Scan auf dieser Seite gehört: der angemeldete Zugang in der Firma dieser Adresse */
export const besitzerAus = ({ firmaNr, firma }: { firmaNr: number; firma: string | null }, konto: string): Besitzer => ({
  konto,
  firma: { nr: firmaNr, pfad: firmenPfad(), name: firma ?? "" },
});
