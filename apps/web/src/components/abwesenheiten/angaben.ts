import { type AbwesenheitAngaben, schutzfrist } from "@haben/core";
import type { getAbwesenheiten } from "../../server/functions/lohn-abwesenheiten.ts";

export type Stand = NonNullable<Awaited<ReturnType<typeof getAbwesenheiten>>>;
export type Eintrag = Stand["abwesenheiten"][number];
export type Felder = Omit<Eintrag, "id" | "employeeId">;

/** Neue Angaben; Termin und Geburt stellen die Tage der Schutzfrist mit, solange sie niemand selbst geändert hat */
export function mitAngaben(w: Felder, teil: Partial<AbwesenheitAngaben>): Felder {
  const angaben = { ...w.angaben, ...teil };
  const [alt, neu] = [schutzfrist(w.angaben), schutzfrist(angaben)];
  if (w.art !== "mutterschutz" || !neu) return { ...w, angaben };
  return { ...w, angaben, von: w.von === "" || w.von === alt?.von ? neu.von : w.von, bis: w.bis === null || w.bis === alt?.bis ? neu.bis : w.bis };
}
