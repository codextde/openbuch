/* Ordnung der Seiten im Seiteneditor: Gruppen von Blättern, die erste Gruppe bleibt der Beleg, jede weitere wird ein neuer */

export type Drehung = 0 | 90 | 180 | 270;

export interface Blatt {
  key: string;
  /** `beleg` oder die ID einer weiteren Datei */
  quelle: string;
  seite: number;
  drehung: Drehung;
}

export interface Ordnung {
  gruppen: Blatt[][];
  /** Weggelassene Seiten; sie lassen sich bis zum Speichern zurückholen */
  weg: Blatt[];
}

type Platz = { gruppe: number; stelle: number };

const ohneLeere = (gruppen: Blatt[][]) => gruppen.filter((gruppe) => gruppe.length > 0);
const ersetzt = (gruppen: Blatt[][], neu: Record<number, Blatt[]>) => gruppen.map((gruppe, i) => neu[i] ?? gruppe);

export function platzVon(gruppen: Blatt[][], key: string): Platz | null {
  const gruppe = gruppen.findIndex((g) => g.some((blatt) => blatt.key === key));
  return gruppe < 0 ? null : { gruppe, stelle: gruppen[gruppe]!.findIndex((blatt) => blatt.key === key) };
}

/** Eine Stelle vor oder zurück; am Rand einer Gruppe wechselt die Seite in die Gruppe daneben */
export function verschieben(o: Ordnung, key: string, richtung: -1 | 1): Ordnung {
  const platz = platzVon(o.gruppen, key);
  if (!platz) return o;
  const { gruppe, stelle } = platz;
  const hier = o.gruppen[gruppe]!;
  const ziel = stelle + richtung;
  if (ziel >= 0 && ziel < hier.length) {
    const neu = hier.toSpliced(stelle, 1).toSpliced(ziel, 0, hier[stelle]!);
    return { ...o, gruppen: ersetzt(o.gruppen, { [gruppe]: neu }) };
  }
  const nachbar = o.gruppen[gruppe + richtung];
  if (!nachbar) return o;
  const dort = richtung < 0 ? [...nachbar, hier[stelle]!] : [hier[stelle]!, ...nachbar];
  return { ...o, gruppen: ohneLeere(ersetzt(o.gruppen, { [gruppe]: hier.toSpliced(stelle, 1), [gruppe + richtung]: dort })) };
}

/** Mit der Maus: die gezogene Seite vor eine andere setzen */
export function einsetzenVor(o: Ordnung, key: string, vorKey: string): Ordnung {
  const von = platzVon(o.gruppen, key);
  if (!von || key === vorKey) return o;
  const blatt = o.gruppen[von.gruppe]![von.stelle]!;
  const ohne = o.gruppen.map((gruppe) => gruppe.filter((b) => b.key !== key));
  const nach = platzVon(ohne, vorKey);
  if (!nach) return o;
  return { ...o, gruppen: ohneLeere(ersetzt(ohne, { [nach.gruppe]: ohne[nach.gruppe]!.toSpliced(nach.stelle, 0, blatt) })) };
}

export function drehen(o: Ordnung, key: string): Ordnung {
  return { ...o, gruppen: o.gruppen.map((g) => g.map((b) => (b.key === key ? { ...b, drehung: ((b.drehung + 90) % 360) as Drehung } : b))) };
}

/** Die letzte Seite bleibt: Ein Beleg ohne Seite geht nicht, dafür gibt es das Löschen */
export function weglassen(o: Ordnung, key: string): Ordnung {
  const platz = platzVon(o.gruppen, key);
  if (!platz || o.gruppen.flat().length === 1) return o;
  const blatt = o.gruppen[platz.gruppe]![platz.stelle]!;
  return { gruppen: ohneLeere(o.gruppen.map((g) => g.filter((b) => b.key !== key))), weg: [...o.weg, blatt] };
}

export function zurueckholen(o: Ordnung, key: string): Ordnung {
  const blatt = o.weg.find((b) => b.key === key);
  if (!blatt) return o;
  const letzte = o.gruppen.length - 1;
  return { gruppen: ersetzt(o.gruppen, { [letzte]: [...o.gruppen[letzte]!, blatt] }), weg: o.weg.filter((b) => b.key !== key) };
}

/** Ab dieser Seite beginnt ein neuer Beleg */
export function trennenAb(o: Ordnung, key: string): Ordnung {
  const platz = platzVon(o.gruppen, key);
  if (!platz || platz.stelle === 0) return o;
  const { gruppe, stelle } = platz;
  const hier = o.gruppen[gruppe]!;
  return { ...o, gruppen: [...o.gruppen.slice(0, gruppe), hier.slice(0, stelle), hier.slice(stelle), ...o.gruppen.slice(gruppe + 1)] };
}

/** Hebt die Trennung vor dieser Gruppe auf */
export function verbinden(o: Ordnung, gruppe: number): Ordnung {
  if (gruppe < 1 || gruppe >= o.gruppen.length) return o;
  return { ...o, gruppen: [...o.gruppen.slice(0, gruppe - 1), [...o.gruppen[gruppe - 1]!, ...o.gruppen[gruppe]!], ...o.gruppen.slice(gruppe + 1)] };
}
