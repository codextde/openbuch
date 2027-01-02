import type { getKassenbelege, getKassenbon, getLadenkasse } from "../../server/functions/ladenkasse.ts";

export type Ladenkasse = Awaited<ReturnType<typeof getLadenkasse>>;
export type Kassenstand = NonNullable<Ladenkasse["stand"]>;
export type Kassenartikel = Ladenkasse["artikel"][number];
export type Bonansicht = Awaited<ReturnType<typeof getKassenbon>>;
export type Belegzeile = Awaited<ReturnType<typeof getKassenbelege>>["belege"][number];

/** Was nach dem Bezahlen vom letzten Verkauf zu sehen bleibt */
export interface LetzterBeleg {
  id: string;
  nummer: number;
  summe: number;
  gegeben: number | null;
  tseAusgefallen: boolean;
}
