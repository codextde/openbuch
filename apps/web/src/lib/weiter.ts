import { pfadAus } from "../openbuch/firmen/pfad-aus.ts";

/** Wohin die Anmeldung nie zurückkehrt: Schnittstellen und die Seiten der Anmeldung selbst, auch hinter dem Anfang einer Firma */
const NIE = ["/api", "/login", "/setup", "/einladung", "/passwort-neu"];

/** Wie der Router: Groß- und Kleinschreibung und %-Zeichen führen auf dieselbe Seite. null, wenn sich der Pfad nicht lesen lässt */
const wieRouter = (pfad: string): string | null => {
  try {
    return decodeURIComponent(pfad).toLowerCase();
  } catch {
    return null;
  }
};

const BASIS = "http://haben.invalid";

/**
 * Ein eigener Pfad der App als Ziel nach der Anmeldung, oder null. Nur relative Pfade derselben Herkunft, kein `//`, kein
 * Backslash und keine Steuerzeichen, die Browser unterschiedlich auslegen: kein offener Redirect. Zurück kommt der
 * normalisierte Pfad mit Suchzeile, ohne Fragment; auch er beginnt nie mit `//` (aus `/.//host` würde sonst `//host`).
 */
export function eigenesZiel(ziel: unknown): string | null {
  if (typeof ziel !== "string" || !ziel.startsWith("/") || ziel.startsWith("//") || /[\\\p{Cc}]/u.test(ziel)) return null;
  const url = new URL(ziel, BASIS);
  if (url.origin !== BASIS || url.pathname.startsWith("//")) return null;
  const seite = wieRouter(url.pathname.slice(pfadAus(url.pathname).length));
  if (seite === null || NIE.some((pfad) => seite === pfad || seite.startsWith(`${pfad}/`))) return null;
  return url.pathname + url.search;
}

/** Ziel nach der Anmeldung aus der rohen Suchzeile der Login-Seite (?weiter=…), oder null */
export function weiterNachAnmeldung(search: string): string | null {
  return eigenesZiel(new URLSearchParams(search).get("weiter"));
}
