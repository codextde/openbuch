import { DATEN_AB_ZEICHEN, type PaletteItem, type PaletteSection } from "../../lib/befehlspalette.ts";
import { normalize } from "../../lib/combobox.ts";
import { NAV_GROUPS } from "../../lib/navigation.ts";
import { hilfeAdresse } from "./ziele.ts";

/** Eintrag in /hilfe/seiten.json, geschrieben beim Bauen der Hilfe (website/openbuch/seitenliste.ts) */
export interface HilfeSeite {
  /** Datei in docs/ ohne .md */
  seite: string;
  titel: string;
  worum: string;
  abschnitte: [id: string, titel: string][];
}

/** Seiten für Server und Schnittstellen: nach allen anderen, wer bucht, sucht sie selten */
const TECHNIK = /^(?:api|webhooks|installation|compose-generator|coolify|kubernetes|plesk|synology|truenas|unraid)\b/;

const TREFFER = 4;
const JE_SEITE = 2;

/** Wörter einer Frage, die nichts eingrenzen: „Wie storniere ich eine Rechnung?“ */
const FUELLWOERTER = new Set(
  "wie was wo wann warum welche welcher welches ich du man wir mein meine meinen kann muss soll darf der die das den dem des ein eine einen einer eines und oder mit in im am zu zum zur auf von vom fur an bei ist hilfe".split(
    " ",
  ),
);

/** Suchwörter in der Vergleichsform der Schnellsuche; besteht die Eingabe nur aus Füllwörtern, zählen sie doch */
function suchwoerter(eingabe: string): { woerter: string[]; frage: boolean } {
  const alle = normalize(eingabe)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const uebrig = alle.filter((wort) => !FUELLWOERTER.has(wort));
  return { woerter: uebrig.length > 0 ? uebrig : alle, frage: uebrig.length > 0 && uebrig.length < alle.length };
}

interface Treffer {
  seite: HilfeSeite;
  abschnitt?: readonly [id: string, titel: string];
  /** Kleiner steht weiter vorn */
  rang: number;
}

function trefferIn(seite: HilfeSeite, woerter: readonly string[]): Treffer[] {
  const passt = (text: string) => woerter.every((wort) => text.includes(wort));
  const titel = normalize(seite.titel);
  const seitentreffer = (rang: number): Treffer => ({ seite, rang });
  const abschnitte = seite.abschnitte.flatMap((abschnitt): Treffer[] => {
    const name = normalize(abschnitt[1]);
    if (passt(name)) return [{ seite, abschnitt, rang: name.startsWith(woerter[0]!) ? 2 : 3 }];
    // „mahnen gebühren“ steht verteilt: Titel „Mahnen“, Abschnitt „Gebühren und Zinsen buchen“
    return passt(`${titel} ${name}`) && woerter.some((wort) => name.includes(wort)) ? [{ seite, abschnitt, rang: 4 }] : [];
  });
  if (passt(titel)) return [seitentreffer(titel.startsWith(woerter[0]!) ? 0 : 1), ...abschnitte];
  return abschnitte.length > 0 || !passt(`${titel} ${normalize(seite.worum)}`) ? abschnitte : [seitentreffer(5)];
}

const suchen = (seiten: readonly HilfeSeite[], woerter: readonly string[]): Treffer[] =>
  seiten
    .flatMap((seite) =>
      trefferIn(seite, woerter)
        .sort((a, b) => a.rang - b.rang)
        .slice(0, JE_SEITE),
    )
    .sort((a, b) => Number(TECHNIK.test(a.seite.seite)) - Number(TECHNIK.test(b.seite.seite)) || a.rang - b.rang || a.seite.titel.length - b.seite.titel.length)
    .slice(0, TREFFER);

/**
 * Wer den Namen einer Seite tippt, will dorthin: Gleichnamige Hilfeseiten stünden im Weg, und jede Seite verlinkt ihre Hilfe selbst. Zu
 * einem ausgeblendeten Bereich findet die Suche nichts, auch keine Hilfe. `seiten`: was über das Menü der Firma hinaus zu finden ist
 */
export const nenntSeite = (seiten: readonly { label: string }[], eingabe: string): boolean =>
  [...NAV_GROUPS.flatMap(({ links }) => links), ...seiten].some(({ label }) => normalize(label).startsWith(normalize(eingabe)));

/**
 * Gruppe „Hilfe“ der Schnellsuche, unter den Daten: Seiten und Abschnitte, deren Namen oder Beschreibung alle Wörter enthalten.
 * Einer Frage genügt ihr längstes Wort, das etwas findet: „Wie melde ich die Dauerfristverlängerung an?“
 */
export function hilfeGruppe(seiten: readonly HilfeSeite[], eingabe: string): PaletteSection | null {
  if (eingabe.trim().length < DATEN_AB_ZEICHEN) return null;
  const { woerter, frage } = suchwoerter(eingabe);
  if (woerter.length === 0) return null;
  const versuche = [woerter, ...(frage ? woerter.toSorted((a, b) => b.length - a.length).map((wort) => [wort]) : [])];
  const treffer = versuche.map((versuch) => suchen(seiten, versuch)).find((liste) => liste.length > 0);
  if (!treffer) return null;
  return {
    id: "hilfe",
    label: "Hilfe",
    items: treffer.map(({ seite, abschnitt }): PaletteItem => {
      const ziel = abschnitt ? `${seite.seite}#${abschnitt[0]}` : seite.seite;
      const titel = abschnitt?.[1] ?? seite.titel;
      return {
        id: `hilfe-${ziel}`,
        kind: "page",
        title: titel,
        meta: abschnitt ? seite.titel : seite.worum,
        icon: "docs",
        page: { key: `hilfe-${ziel}`, label: titel, group: "Hilfe", icon: "docs", to: hilfeAdresse(ziel), externalTarget: "_blank" },
      };
    }),
  };
}
