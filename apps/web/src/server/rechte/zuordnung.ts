import funktionen from "./funktionen.json";
import routen from "./routen.json";

/*
 * Bereich je Server Function und API-Route: eine Zeile je Funktion in funktionen.json („datei:name“) und je Route in
 * routen.json. Was fehlt, bleibt beim Inhaber; zuordnung.test.ts meldet es. Eine neue Funktion trägt ihre Zeile dort ein.
 */

export const FUNKTIONEN: Readonly<Record<string, string>> = funktionen;
export const ROUTEN: Readonly<Record<string, string>> = routen;

/** Angaben, die TanStack Start jeder übersetzten Server Function mitgibt */
export interface FunktionsAngaben {
  name: string;
  filename: string;
}

/** Bereich einer Server Function; ohne Angaben (im Test nicht übersetzt) oder ohne Eintrag undefined */
export function bereichDerFunktion(meta: Partial<FunktionsAngaben> | undefined): string | undefined {
  const datei = meta?.filename?.replaceAll("\\", "/").match(/(?:^|\/)server\/functions\/([^/]+)\.ts$/)?.[1];
  if (!datei || !meta?.name) return undefined;
  const schluessel = `${datei}:${meta.name}`;
  return Object.hasOwn(FUNKTIONEN, schluessel) ? FUNKTIONEN[schluessel] : undefined;
}

const PLATZHALTER = /^\$/;
const muster = Object.keys(ROUTEN).map((schluessel) => {
  const teile = schluessel.split("/");
  return { schluessel, teile, feste: teile.filter((teil) => !PLATZHALTER.test(teil)).length };
});

/**
 * Bereich einer API-Route aus dem Pfad der Anfrage; der Treffer mit den meisten festen Teilen gewinnt. Ein kodierter Teil
 * passt nur auf einen Platzhalter, also nie auf einen anderen Bereich als den, den der Router wählt.
 */
export function bereichDerRoute(pathname: string): string | undefined {
  const pfad = pathname.match(/^\/api\/(.+?)\/?$/)?.[1]?.split("/");
  if (!pfad) return undefined;
  const treffer = muster
    .filter(({ teile }) => teile.length === pfad.length && teile.every((teil, i) => (PLATZHALTER.test(teil) ? pfad[i] !== "" : teil === pfad[i])))
    .sort((a, b) => b.feste - a.feste);
  return treffer[0] && ROUTEN[treffer[0].schluessel];
}
