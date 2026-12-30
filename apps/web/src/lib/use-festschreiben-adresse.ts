import { useEffect } from "react";

/**
 * Öffnet die Rückfrage vor dem Festschreiben, wenn die Adresse mit #festschreiben endet, etwa beim Link eines KI-Assistenten.
 * Es ist derselbe Klick wie auf den Knopf, mit denselben Prüfungen; bestätigen muss der Nutzer selbst. Der Anker
 * verschwindet dabei, damit ein Neuladen nicht noch einmal fragt.
 */
export function useFestschreibenAdresse(): void {
  useEffect(() => {
    if (window.location.hash !== "#festschreiben") return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    // Kopf und Leiste haben je einen Knopf, sichtbar ist einer
    const knoepfe = document.querySelectorAll<HTMLButtonElement>("button[data-festschreiben]");
    [...knoepfe].find((knopf) => knopf.getClientRects().length > 0)?.click();
  }, []);
}
