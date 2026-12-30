import { useEffect } from "react";

/** Das Menü ist länger als viele Bildschirme: Nach dem Laden und beim Öffnen am Handy rückt der Punkt der Seite in seine Mitte, wenn er nicht zu sehen ist */
export function useMenuepunktImBild(pfad: string, offen: boolean): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: Mit der Seite wechselt der markierte Punkt, mit dem Menü seine Sichtbarkeit
  useEffect(() => {
    const menue = document.getElementById("hauptmenue");
    const punkt = [...(menue?.querySelectorAll('[aria-current="page"]') ?? [])].find((link) => link.checkVisibility());
    if (!menue || !punkt) return;
    const [rahmen, zeile] = [menue.getBoundingClientRect(), punkt.getBoundingClientRect()];
    if (zeile.top >= rahmen.top && zeile.bottom <= rahmen.bottom) return;
    menue.scrollTop += (zeile.top + zeile.bottom - rahmen.top - rahmen.bottom) / 2;
  }, [pfad, offen]);
}
