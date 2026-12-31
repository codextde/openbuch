import { NAV_GROUPS, type NavGroup, STEUERBERATUNG_NAV, VERTRIEB_NAV } from "../../lib/navigation.ts";
import type { Rolle } from "../../lib/rollen.ts";
import type { Rechte } from "./bereiche.ts";
import { seitenAnsicht, type SeitenKonto } from "./seiten.ts";

/** Das angemeldete Konto aus dem Kontext von `_app`: `role` ist die Ansicht der Seite, `konto` die Rolle des Zugangs */
export interface KontextKonto {
  role: Rolle;
  konto: Rolle;
  rechte: Rechte;
  unterlagen?: boolean;
}

export const seitenKonto = ({ konto, rechte, unterlagen = false }: KontextKonto): SeitenKonto => ({ role: konto, rechte, unterlagen });

export const hatEinzelrechte = ({ konto, rechte }: KontextKonto) => konto === "mitarbeiter" || (konto === "steuerberatung" && Object.keys(rechte).length > 0);

export const siehtPfad = (user: KontextKonto, pfad: string) => seitenAnsicht(seitenKonto(user), pfad) !== null;

/** Ob das Konto auf der Seite auch etwas anlegen oder ändern darf */
export const bearbeitetPfad = (user: KontextKonto, pfad: string) => {
  const ansicht = seitenAnsicht(seitenKonto(user), pfad);
  return ansicht !== null && !ansicht.nurLesen && ansicht.ansicht === "inhaber";
};

const FUER_MICH: NavGroup = {
  label: "Für mich",
  icon: "badge",
  hinweis: "Deine eigenen Abrechnungen und Bescheinigungen",
  links: [{ to: "/meine-unterlagen", icon: "payroll", label: "Meine Unterlagen", fest: true }],
};

/** Gruppen der Hauptnavigation, auf die Seiten des Kontos gekürzt; ohne einzelne Rechte die der Rolle, dazu die eigenen Unterlagen */
export const navGruppen = (user: KontextKonto): readonly NavGroup[] => (user.unterlagen ? [...gruppenDerRolle(user), FUER_MICH] : gruppenDerRolle(user));

function gruppenDerRolle(user: KontextKonto): readonly NavGroup[] {
  if (user.konto === "inhaber") return NAV_GROUPS;
  if (user.konto === "vertrieb") return VERTRIEB_NAV;
  if (!hatEinzelrechte(user)) return STEUERBERATUNG_NAV;
  return NAV_GROUPS.map((gruppe) => ({ ...gruppe, links: gruppe.links.filter((link) => siehtPfad(user, link.to)) }));
}
