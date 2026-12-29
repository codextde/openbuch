import { BEREICH_LISTE, type Rechte, VORLAGEN } from "./bereiche.ts";

/** SSO: Gruppen des Anbieters mit der Vorlage ihrer Rechte, aus OIDC_GROUP_RECHTE („gruppe=vorlage,gruppe=vorlage“) */
export type Gruppenrechte = readonly { gruppe: string; rechte: Rechte }[] | null;

/** Leer ohne Angabe, null bei einem Fehler. Der Name einer Gruppe darf „=“ enthalten, die Vorlage steht hinter dem letzten */
export function gruppenrechteLesen(wert: string | undefined): Gruppenrechte {
  if (!wert?.trim()) return [];
  const eintraege = wert.split(",").map((teil) => {
    const stelle = teil.lastIndexOf("=");
    const vorlage = VORLAGEN.find(({ key }) => key === teil.slice(stelle + 1).trim());
    const gruppe = teil.slice(0, stelle).trim();
    return stelle > 0 && gruppe && vorlage ? { gruppe, rechte: vorlage.rechte } : null;
  });
  return eintraege.every((eintrag) => eintrag !== null) ? eintraege : null;
}

/** Rechte aus allen Gruppen zusammen, je Bereich die höhere Stufe; null, wenn die Person in keiner ist */
export function rechteAusGruppen(gruppen: Gruppenrechte | undefined, mitglied: readonly string[]): Rechte | null {
  const treffer = (gruppen ?? []).filter(({ gruppe }) => mitglied.includes(gruppe));
  if (treffer.length === 0) return null;
  return Object.fromEntries(
    BEREICH_LISTE.flatMap((bereich) => {
      const stufen = treffer.flatMap(({ rechte }) => rechte[bereich] ?? []);
      return stufen.length === 0 ? [] : [[bereich, stufen.includes("bearbeiten") ? "bearbeiten" : "lesen"]];
    }),
  );
}
