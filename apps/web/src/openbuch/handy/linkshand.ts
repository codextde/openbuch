import { browserspeicher } from "../speicher.ts";

/* Auf welcher Seite der Plus-Knopf sitzt; je Gerät, denn die Hand gehört zum Handy, nicht zum Konto */

const SCHLUESSEL = "openbuch-linkshand";
const GEAENDERT = "openbuch-linkshand-geaendert";

export const istLinkshand = (): boolean => browserspeicher.lies(SCHLUESSEL) === "an";

export function setzeLinkshand(an: boolean): void {
  if (an) browserspeicher.merke(SCHLUESSEL, "an");
  else browserspeicher.vergiss(SCHLUESSEL);
  dispatchEvent(new Event(GEAENDERT));
}

export function abonniereLinkshand(tun: () => void): () => void {
  addEventListener(GEAENDERT, tun);
  addEventListener("storage", tun);
  return () => {
    removeEventListener(GEAENDERT, tun);
    removeEventListener("storage", tun);
  };
}
