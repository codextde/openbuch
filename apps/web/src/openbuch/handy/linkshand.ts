/* Auf welcher Seite der Plus-Knopf sitzt; je Gerät, denn die Hand gehört zum Handy, nicht zum Konto */

const SCHLUESSEL = "openbuch-linkshand";
const GEAENDERT = "openbuch-linkshand-geaendert";

export function istLinkshand(): boolean {
  try {
    return localStorage.getItem(SCHLUESSEL) === "an";
  } catch {
    return false;
  }
}

export function setzeLinkshand(an: boolean): void {
  if (an) localStorage.setItem(SCHLUESSEL, "an");
  else localStorage.removeItem(SCHLUESSEL);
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
