/**
 * Beträge ausblenden, solange jemand mitliest (DB-007, DB-029). Die Wahl liegt je Gerät im Browser. Verdeckt wird, was wie ein
 * Betrag aussieht, ohne die Seite umzubauen: Die Stellen bekommen über die CSS Custom Highlight API eine Farbe wie ein Balken
 * (`::highlight(privat)` in styles/privatmodus.css). Eingabefelder bleiben lesbar.
 */
export const PRIVAT_KEY = "haben-privat";
const HERVORHEBUNG = "privat";

/** Läuft vor dem ersten Zeichnen (__root.tsx): Bis die Beträge gefunden sind, bleibt der Inhalt unsichtbar */
export const PRIVAT_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(PRIVAT_KEY)})==="1"&&window.CSS&&CSS.highlights)document.documentElement.dataset.privat="sucht"}catch(e){}})();`;

/** „1.234,56 €“, „-12 €“, „3 T€“ und Beträge ohne Zeichen mit zwei Nachkommastellen wie in Tabellen; kein Datum und kein Prozentsatz */
const BETRAG = /(?<![\d.,])[-+−–]?\d{1,3}(?:\.\d{3})*(?:,\d{2})(?![\d.,]|\s?%)|(?<![\d.,])[-+−–]?\d[\d.]*(?:,\d+)?(?=\s?(?:€|T€|EUR\b|Mio))/g;

/** Anfang und Ende jedes Betrags in einem Text */
export const betraegeIn = (text: string): [number, number][] => [...text.matchAll(BETRAG)].map((t) => [t.index, t.index + t[0].length]);

export const privatMoeglich = (): boolean => typeof CSS !== "undefined" && "highlights" in CSS;
export const liesPrivat = (): boolean => document.documentElement.dataset.privat !== undefined;

const hoerer = new Set<() => void>();
export function abonnierePrivat(melde: () => void): () => void {
  hoerer.add(melde);
  return () => hoerer.delete(melde);
}

export function setzePrivat(an: boolean): void {
  if (an) document.documentElement.dataset.privat = "sucht";
  else delete document.documentElement.dataset.privat;
  try {
    if (an) localStorage.setItem(PRIVAT_KEY, "1");
    else localStorage.removeItem(PRIVAT_KEY);
  } catch {
    // Ohne Speicher gilt die Wahl bis zum Neuladen
  }
  for (const melde of hoerer) melde();
}

function verdecke(): void {
  const texte = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const stellen: Range[] = [];
  while (texte.nextNode()) {
    const knoten = texte.currentNode as Text;
    const eltern = knoten.parentElement;
    if (!eltern || eltern.closest("script, style, textarea, .visually-hidden")) continue;
    for (const [von, bis] of betraegeIn(knoten.data)) {
      const stelle = new Range();
      stelle.setStart(knoten, von);
      stelle.setEnd(knoten, bis);
      stellen.push(stelle);
    }
  }
  CSS.highlights.set(HERVORHEBUNG, new Highlight(...stellen));
  document.documentElement.dataset.privat = "an";
}

/** Hält die Beträge der Seite verdeckt, auch wenn sich ihr Inhalt ändert; die Rückgabe gibt sie wieder frei */
export function verdeckeLaufend(): () => void {
  if (!privatMoeglich()) return () => undefined;
  // let: höchstens ein Durchgang je Bild, auch wenn sich viel auf einmal ändert
  let bild = 0;
  const neu = () => {
    cancelAnimationFrame(bild);
    bild = requestAnimationFrame(verdecke);
  };
  verdecke();
  const beobachter = new MutationObserver(neu);
  beobachter.observe(document.body, { childList: true, characterData: true, subtree: true });
  return () => {
    beobachter.disconnect();
    cancelAnimationFrame(bild);
    CSS.highlights.delete(HERVORHEBUNG);
  };
}
