import { isKapitalgesellschaft, isPersonengesellschaft, type Rechtsform } from "@haben/core";
import { AUSBLENDBAR } from "../../lib/bereiche.ts";
import { NAV_GROUPS, navLinkSichtbar } from "../../lib/navigation.ts";

/*
 * Letzter Schritt der Einrichtung: eine Liste zum Ankreuzen, was im Menü steht. Beim ersten Mal ist vorgewählt, was ein
 * Betrieb dieser Rechtsform meist braucht; alles andere bleibt über einen Haken erreichbar.
 */

export interface MenueEintrag {
  label: string;
  hinweis?: string;
  /** Menüpunkte und Funktionen, die der Haken zeigt (lib/bereiche.ts) */
  zeigt: readonly string[];
}

export const MENUE_GRUPPEN: readonly { titel: string; eintraege: readonly MenueEintrag[] }[] = [
  {
    titel: "Verkauf",
    eintraege: [
      { label: "Rechnungen schreiben", zeigt: ["rechnungserstellung"] },
      { label: "Mahnen", zeigt: ["mahnwesen"] },
      { label: "Angebote", zeigt: ["/angebote"] },
      { label: "Auftragsbestätigungen und Lieferscheine", zeigt: ["/auftragsbestaetigungen", "/lieferscheine"] },
      { label: "Artikel", hinweis: "Preise und Leistungen zum Einfügen", zeigt: ["/artikel"] },
      { label: "Zeiten für Kunden", zeigt: ["/leistungen"] },
      { label: "Lastschriften", hinweis: "Geld bei Kunden einziehen", zeigt: ["/lastschriften"] },
      { label: "Textbausteine", zeigt: ["/textbausteine"] },
    ],
  },
  {
    titel: "Ausgaben",
    eintraege: [
      { label: "Feste Ausgaben", hinweis: "Miete, Versicherung, Abos", zeigt: ["/dauerbelege"] },
      { label: "Überweisungen", hinweis: "Mehrere Rechnungen auf einmal bezahlen", zeigt: ["/ueberweisungen"] },
      { label: "Pauschalen", hinweis: "Homeoffice, Fahrten, Verpflegung", zeigt: ["/pauschalen"] },
      { label: "Reisekosten", zeigt: ["/reisekosten"] },
      { label: "Fahrtenbuch", zeigt: ["/fahrtenbuch"] },
      { label: "Anlagen", hinweis: "Rechner, Möbel, Fahrzeuge", zeigt: ["/anlagen"] },
    ],
  },
  {
    titel: "Geld und Personal",
    eintraege: [
      { label: "Kasse", hinweis: "Bargeld einnehmen", zeigt: ["/kasse"] },
      { label: "Ladenkasse", hinweis: "Im Laden verkaufen, mit eigener TSE", zeigt: ["/ladenkasse"] },
      { label: "Darlehen", zeigt: ["/darlehen"] },
      { label: "Kautionen und durchlaufende Gelder", zeigt: ["/sonstige-posten"] },
      { label: "Lohn", hinweis: "Angestellte, Minijobs, Geschäftsführung", zeigt: ["/lohn", "/sv-meldeportal"] },
      { label: "Archiv", hinweis: "Unterlagen aus einem früheren Programm", zeigt: ["/archiv"] },
    ],
  },
];

const NAV_LINKS = new Map(NAV_GROUPS.flatMap((gruppe) => gruppe.links.map((link) => [link.to, link] as const)));

/** Gibt es den Eintrag bei dieser Rechtsform? Etwa keine Pauschalen in der GmbH */
function gibtEs({ zeigt }: MenueEintrag, rechtsform: Rechtsform): boolean {
  const kontext = { gesellschaft: isKapitalgesellschaft(rechtsform), gbr: isPersonengesellschaft(rechtsform), bilanz: true, hatMitarbeiter: true };
  return zeigt.some((schluessel) => {
    const link = NAV_LINKS.get(schluessel);
    return !link || navLinkSichtbar(link, kontext);
  });
}

export const menueGruppen = (rechtsform: Rechtsform) =>
  MENUE_GRUPPEN.map((gruppe) => ({ ...gruppe, eintraege: gruppe.eintraege.filter((eintrag) => gibtEs(eintrag, rechtsform)) }));

/** Was beim ersten Mal nicht angekreuzt ist: nichts, was schon Daten hat (`genutzt`), und alles, was schon ausgeblendet ist */
export function vorgabeAusgeblendet({
  rechtsform,
  freiberuflich,
  wechsel,
  genutzt,
  ausgeblendet,
}: {
  rechtsform: Rechtsform;
  freiberuflich: boolean;
  wechsel: boolean | null;
  genutzt: readonly string[];
  ausgeblendet: readonly string[];
}): string[] {
  const kapital = isKapitalgesellschaft(rechtsform);
  const selten = [
    "/lastschriften",
    "/textbausteine",
    "/ueberweisungen",
    "/fahrtenbuch",
    "/kasse",
    "/ladenkasse",
    "/darlehen",
    "/sonstige-posten",
    ...(freiberuflich ? ["/auftragsbestaetigungen", "/lieferscheine", "/artikel"] : ["/leistungen"]),
    ...(kapital ? [] : ["/reisekosten", "/lohn", "/sv-meldeportal"]),
    ...(wechsel === false ? ["/archiv"] : []),
  ];
  return [...new Set([...selten.filter((punkt) => !genutzt.includes(punkt)), ...ausgeblendet])].sort();
}

/** true = angekreuzt, null = nur ein Teil steht im Menü */
export function angekreuzt({ zeigt }: MenueEintrag, ausgeblendet: readonly string[]): boolean | null {
  const aus = zeigt.filter((schluessel) => ausgeblendet.includes(schluessel)).length;
  if (aus === 0) return true;
  return aus === zeigt.length ? false : null;
}

export function umgeschaltet({ zeigt }: MenueEintrag, ausgeblendet: readonly string[], an: boolean): string[] {
  const rest = ausgeblendet.filter((schluessel) => !zeigt.includes(schluessel));
  return (an ? rest : [...rest, ...zeigt]).filter((schluessel) => AUSBLENDBAR.includes(schluessel)).sort();
}
