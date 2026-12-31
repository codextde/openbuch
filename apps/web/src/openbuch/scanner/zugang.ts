import { zuLangeStill } from "../handy/sperre.ts";
import { browserspeicher } from "../speicher.ts";

/*
 * Wer auf diesem Gerät gerade angemeldet ist. Ohne Netz prüft das kein Server; die Seite vom Gerät (offline.tsx) zeigt deshalb nur
 * dem hier Gemerkten, was wartet. Die App merkt ihn beim Öffnen und vergisst ihn beim Abmelden. Mit App-Sperre gilt das wie in der
 * App nur bis zehn Minuten nach der letzten Bedienung. Fehlt der Eintrag, bleibt alles zu; scannen geht immer.
 */

const SCHLUESSEL = "openbuch-scanner-zugang";

export const merkeZugang = (konto: string, sperre: boolean) => browserspeicher.merke(SCHLUESSEL, JSON.stringify({ konto, sperre }));
export const vergissZugang = () => browserspeicher.vergiss(SCHLUESSEL);

function gemerkt(): { konto?: unknown; sperre?: unknown } {
  try {
    return (JSON.parse(browserspeicher.lies(SCHLUESSEL) ?? "{}") as { konto?: unknown; sperre?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}

export const hatSperre = (): boolean => gemerkt().sperre !== false;
export const darfSehen = (konto: string): boolean => gemerkt().konto === konto && !(hatSperre() && zuLangeStill());
