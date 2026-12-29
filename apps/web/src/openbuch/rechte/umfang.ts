import type { Rolle } from "../../lib/rollen.ts";
import { type Bereich, type Rechte, reicht, type Stufe, wirksameRechte } from "./bereiche.ts";

/** Was eine Rolle ohne einzelne Rechte schon kann, in Bereichen ausgedrückt, neben `wirksameRechte`; ein Inhaber lässt sich so nicht fassen */
const GRUNDUMFANG: Record<Rolle, Rechte | null> = {
  inhaber: null,
  mitarbeiter: {},
  vertrieb: { verkauf: "bearbeiten" },
  steuerberatung: { belege: "lesen", verkauf: "lesen", buchhaltung: "lesen", exporte: "lesen" },
};

/** Ob `eigene` alles umfasst, was eine Rolle mit ihren Rechten kann; Inhaberrechte nie */
export function umfasst(eigene: Rechte, role: Rolle, rechte: Rechte): boolean {
  const grund = GRUNDUMFANG[role];
  if (!grund) return false;
  return [grund, wirksameRechte(role, rechte)].every((teil) =>
    (Object.entries(teil) as [Bereich, Stufe][]).every(([bereich, stufe]) => reicht(eigene, bereich, stufe)),
  );
}
