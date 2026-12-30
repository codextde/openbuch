import { EINLADBARE_ROLLEN, type EinladbareRolle, type Rolle, ROLLEN_LABEL } from "../../lib/rollen.ts";
import { BEREICHE, type Bereich, moeglicheBereiche, type Rechte, reicht, type Stufe, type Vorlage, vorlagenFuer, vorlagenName } from "./bereiche.ts";
import { umfasst } from "./umfang.ts";

/** Was ein Konto vergeben kann: ein Inhaber alles (null), wer Zugänge verwaltet höchstens seine eigenen Rechte */
export type Grenze = Rechte | null;

export const vergebbareRollen = (grenze: Grenze): EinladbareRolle[] => EINLADBARE_ROLLEN.filter((rolle) => grenze === null || umfasst(grenze, rolle, {}));

export const vergebbareVorlagen = (role: Rolle, grenze: Grenze): Vorlage[] =>
  vorlagenFuer(role).filter((vorlage) => grenze === null || umfasst(grenze, role, vorlage.rechte));

export interface BereichWahl {
  bereich: Bereich;
  label: string;
  hinweis: string;
  optionen: { value: Stufe | ""; label: string }[];
}

/** Bereiche, die der Lesezugang der Steuerberatung schon enthält */
const LIEST_IMMER: readonly Bereich[] = ["belege", "buchhaltung"];

/** Die Bereiche einer Rolle mit den Stufen, die sich dort wählen lassen */
export function bereichWahlen(role: Rolle, grenze: Grenze): BereichWahl[] {
  return moeglicheBereiche(role).flatMap((bereich) => {
    const { label, hinweis } = BEREICHE[bereich];
    const immer = role === "steuerberatung" && LIEST_IMMER.includes(bereich);
    const stufen = (BEREICHE[bereich].stufen as readonly Stufe[]).filter(
      (stufe) => !(immer && stufe === "lesen") && (grenze === null || reicht(grenze, bereich, stufe)),
    );
    if (stufen.length === 0) return [];
    const name = (stufe: Stufe) => (BEREICHE[bereich].stufen.length === 1 ? "Erlaubt" : stufe === "lesen" ? "Ansehen" : "Bearbeiten");
    return [
      {
        bereich,
        label,
        hinweis,
        optionen: [{ value: "" as const, label: immer ? "Ansehen" : "Kein Zugriff" }, ...stufen.map((value) => ({ value, label: name(value) }))],
      },
    ];
  });
}

/** Womit ein Formular für die Rolle beginnt: der ersten Vorlage, die das Konto vergeben darf */
export const ersteRechte = (role: Rolle, grenze: Grenze): Rechte => vergebbareVorlagen(role, grenze)[0]?.rechte ?? {};

/** Rolle mit dem Namen ihrer Rechte, etwa „Mitarbeiter · Büro“ */
export const zugangLabel = (role: Rolle, rechte: Rechte = {}): string =>
  moeglicheBereiche(role).length === 0 || (role === "steuerberatung" && Object.keys(rechte).length === 0)
    ? ROLLEN_LABEL[role]
    : `${ROLLEN_LABEL[role]} · ${vorlagenName(role, rechte)}`;
