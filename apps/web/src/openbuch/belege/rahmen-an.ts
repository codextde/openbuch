import { useEffect, useState } from "react";

const SCHLUESSEL = "openbuch-rahmen-ziehen";

/** Ob in der Belegvorschau ein Rahmen gezogen wird; je Gerät gemerkt, denn am Handy ersetzt er das Rollen mit einem Finger */
export function useRahmenAn(): [boolean, (an: boolean) => void] {
  const [an, setAn] = useState(false);
  // Erst nach dem Laden: Der Server kennt die Wahl nicht
  useEffect(() => {
    try {
      setAn(localStorage.getItem(SCHLUESSEL) === "ja");
    } catch {
      // Speicher gesperrt: Die Wahl gilt nur für diesen Beleg
    }
  }, []);
  return [
    an,
    (neu) => {
      setAn(neu);
      try {
        localStorage.setItem(SCHLUESSEL, neu ? "ja" : "nein");
      } catch {
        // wie oben
      }
    },
  ];
}
