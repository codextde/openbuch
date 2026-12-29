import { useEffect, useState } from "react";

/**
 * deploy/einrichten.sh druckt den Link zur Ersteinrichtung mit dem Code als #code=…. Den Teil nach # schickt der Browser
 * nicht an den Server, er steht also in keinem Log eines Proxys und in keinem Referer.
 */
export function codeAusLink(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("code")?.trim() ?? "";
}

/** Übernimmt den Code ins Feld und nimmt ihn aus der Adresse, damit er nicht im Verlauf des Browsers bleibt. Gibt zurück, ob einer da war */
export function useEinrichtungslink(uebernehmen: (code: string) => void): boolean {
  const [ausLink, setAusLink] = useState(false);
  useEffect(() => {
    const lesen = () => {
      const code = codeAusLink(window.location.hash);
      if (!code) return;
      uebernehmen(code);
      setAusLink(true);
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    };
    lesen();
    // Ist die Seite schon offen, lädt der Browser sie für einen Link mit anderem # nicht neu
    window.addEventListener("hashchange", lesen);
    return () => window.removeEventListener("hashchange", lesen);
  }, [uebernehmen]);
  return ausLink;
}
