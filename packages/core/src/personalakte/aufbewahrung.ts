import { kalenderjahr, kalenderjahrZeitraum } from "../wirtschaftsjahr.ts";
import { AKTE_ARTEN, type AkteArt } from "./arten.ts";

/* Bis wann ein Dokument der Personalakte bleiben muss. OpenBuch schlägt danach das Löschen vor und löscht nie selbst. */

export interface Aufbewahrungsfrist {
  /** Letzter Tag der Aufbewahrung; null, solange er nicht feststeht */
  bis: string | null;
  grund: string;
}

/** Letzte Betriebsprüfung der Rentenversicherung (§ 28p SGB IV): Tag ihres Endes und letzter geprüfter Monat (JJJJ-MM) */
export interface Betriebspruefung {
  am: string;
  geprueftBis: string;
}

const jahresende = (jahr: number): string => kalenderjahrZeitraum(jahr).bis;
/** Entgeltunterlagen gelten für alle Monate der Beschäftigung, solange sie nicht zu einem Monat oder Jahr gehören */
const letzterMonat = (art: AkteArt, zeit: string, austritt: string | null): string | null => {
  if (AKTE_ARTEN[art].zeit === "monat") return zeit.slice(0, 7);
  if (AKTE_ARTEN[art].zeit === "jahr") return `${zeit.slice(0, 4)}-12`;
  return austritt?.slice(0, 7) ?? null;
};

function entgeltunterlage(art: AkteArt, zeit: string, austritt: string | null, pruefung: Betriebspruefung | null): Aufbewahrungsfrist {
  const monat = letzterMonat(art, zeit, austritt);
  if (monat === null) return { bis: null, grund: "Die Beschäftigung läuft noch." };
  if (!pruefung || pruefung.geprueftBis < monat) {
    return { bis: null, grund: "Die Betriebsprüfung der Rentenversicherung für diese Zeit steht noch aus (§ 28f Abs. 1 SGB IV)." };
  }
  const nachPruefung = jahresende(kalenderjahr(pruefung.am) + 1);
  const lohnkonto = jahresende(kalenderjahr(`${monat}-01`) + 6);
  return nachPruefung > lohnkonto
    ? { bis: nachPruefung, grund: "Bis zum Ende des Jahres nach der Betriebsprüfung (§ 28f Abs. 1 SGB IV)." }
    : { bis: lohnkonto, grund: "Sechs Jahre wie das Lohnkonto (§ 41 Abs. 1 Satz 9 EStG)." };
}

export function aufbewahrung(d: { art: AkteArt; zeit: string; austritt: string | null }, pruefung: Betriebspruefung | null): Aufbewahrungsfrist {
  const { frist } = AKTE_ARTEN[d.art];
  const jahr = Number(d.zeit.slice(0, 4));
  if (frist === "entgelt") return entgeltunterlage(d.art, d.zeit, d.austritt, pruefung);
  if (frist === "jahre4") return { bis: jahresende(jahr + 4), grund: "Vier Jahre, so lange lässt sich eine Erstattung fordern (§ 6 AAG)." };
  if (frist === "jahre3") return { bis: jahresende(jahr + 3), grund: "Drei Jahre; danach fehlt in der Regel der Grund, es zu behalten (Art. 17 DSGVO)." };
  return d.austritt === null
    ? { bis: null, grund: "Die Beschäftigung läuft noch." }
    : { bis: jahresende(kalenderjahr(d.austritt) + 3), grund: "Drei Jahre nach dem Austritt, bis Ansprüche verjährt sind (§§ 195, 199 BGB)." };
}

export interface AkteAngaben {
  art: AkteArt;
  zeit: string;
}

/**
 * Längste Frist aus Art und Zeit von heute und denen, unter denen das Dokument früher lag. Sonst wäre ein Arbeitsvertrag nach
 * dem Umbenennen in eine Abmahnung nach drei Jahren zu löschen.
 */
export function laengsteAufbewahrung(
  d: AkteAngaben & { fruehere: readonly AkteAngaben[]; austritt: string | null },
  pruefung: Betriebspruefung | null,
): Aufbewahrungsfrist {
  const heutige = aufbewahrung(d, pruefung);
  const rang = (f: Aufbewahrungsfrist) => f.bis ?? "9999-12-31";
  const laengste = d.fruehere
    .map((f) => ({ f, frist: aufbewahrung({ ...f, austritt: d.austritt }, pruefung) }))
    .toSorted((a, b) => rang(b.frist).localeCompare(rang(a.frist)))[0];
  if (!laengste || rang(laengste.frist) <= rang(heutige)) return heutige;
  return { bis: laengste.frist.bis, grund: `Lag vorher als „${AKTE_ARTEN[laengste.f.art].label}“ in der Akte. ${laengste.frist.grund}` };
}
