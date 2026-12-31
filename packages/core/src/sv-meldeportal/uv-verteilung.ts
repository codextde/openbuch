import type { BasisPoints, Cents } from "../money.ts";

/*
 * Entgelt und Stunden einer Person je Gefahrtarifstelle. Das Entgelt zählt bis zum Höchstjahresarbeitsverdienst, ungekürzt auch
 * bei einem Teil des Jahres und über alle Tarifstellen zusammen (DGUV, Verfahrensbeschreibung zum Lohnnachweis 2.4, UVEGSUMM);
 * die Monate füllen ihn der Reihe nach.
 */

export interface UvTarifstelle {
  id: string;
  nummer: string;
  name: string;
  /** Kalenderjahre, für die der Bescheid gilt; `bisJahr` null ohne Ende */
  abJahr: number;
  bisJahr: number | null;
}

/** Aufteilung einer Person auf Tarifstellen ab einem Monat, zusammen 10.000 */
export interface UvZuordnung {
  /** Erster Tag des Monats, JJJJ-MM-TT */
  ab: string;
  anteile: { tarifstelle: string; anteil: BasisPoints }[];
}

/** Monat mit Entgelt; was ein bisheriges Programm abgerechnet hat, steht als ein Block in seinem letzten Monat */
export interface UvMonat {
  monat: number;
  entgelt: Cents;
  /** Hundertstelstunden; null, wenn sie nicht feststehen */
  stunden: number | null;
  vortrag?: true;
}

export interface UvSumme {
  tarifstelle: UvTarifstelle;
  entgelt: Cents;
  stunden: number | null;
}

export const uvTarifstellenImJahr = (alle: readonly UvTarifstelle[], jahr: number): UvTarifstelle[] =>
  alle.filter((t) => t.abJahr <= jahr && (t.bisJahr === null || t.bisJahr >= jahr));

/** Aufteilung im Monat; eine einzige Tarifstelle braucht keine Zuordnung. null, wenn sie fehlt oder nicht mehr passt */
export function uvAnteile(
  tarifstellen: readonly UvTarifstelle[],
  zuordnungen: readonly UvZuordnung[],
  jahr: number,
  monat: number,
): UvZuordnung["anteile"] | null {
  const gueltig = uvTarifstellenImJahr(tarifstellen, jahr);
  if (gueltig.length === 1) return [{ tarifstelle: gueltig[0]!.id, anteil: 10_000 }];
  const tag = `${jahr}-${String(monat).padStart(2, "0")}-01`;
  const z = zuordnungen.filter((x) => x.ab <= tag).sort((a, b) => b.ab.localeCompare(a.ab))[0];
  return z?.anteile.every((a) => gueltig.some((t) => t.id === a.tarifstelle)) ? z.anteile : null;
}

/** Teilt einen ganzzahligen Betrag nach Gewichten; der Rest geht an die Teile mit dem größten Bruchteil */
export function nachGewicht(betrag: number, gewichte: readonly number[]): number[] {
  const summe = gewichte.reduce((s, g) => s + g, 0);
  if (summe === 0) return gewichte.map(() => 0);
  const genau = gewichte.map((g) => (betrag * g) / summe);
  const teile = genau.map(Math.floor);
  const rest = betrag - teile.reduce((s, t) => s + t, 0);
  const groesste = genau.map((g, i) => ({ i, bruch: g - Math.floor(g) })).sort((a, b) => b.bruch - a.bruch || a.i - b.i);
  for (const { i } of groesste.slice(0, rest)) teile[i]! += 1;
  return teile;
}

export interface UvVerteilung {
  /** Nur die hier abgerechneten Monate: Für die davor meldet das bisherige Programm einen eigenen Lohnnachweis */
  eigene: UvSumme[];
  /** Mit den Monaten des bisherigen Programms, für die Jahresmeldung */
  jahr: UvSumme[];
}

type MonatsTeil = UvSumme & { vortrag: boolean };

function monatsTeile(m: UvMonat, entgelt: Cents, anteile: UvZuordnung["anteile"] | null, tarifstellen: readonly UvTarifstelle[]): MonatsTeil[] | null {
  if (!anteile) return null;
  const gewichte = anteile.map((a) => a.anteil);
  const betraege = nachGewicht(entgelt, gewichte);
  const stunden = m.stunden === null ? null : nachGewicht(m.stunden, gewichte);
  return anteile.map((a, i) => ({
    tarifstelle: tarifstellen.find((t) => t.id === a.tarifstelle)!,
    entgelt: betraege[i]!,
    stunden: stunden?.[i] ?? null,
    vortrag: m.vortrag ?? false,
  }));
}

/** Verteilung des Jahres; null, wenn für einen Monat mit Entgelt die Zuordnung fehlt. `aufgezeichnet` ersetzt die gerechneten Stunden */
export function uvVerteilung(
  monate: readonly UvMonat[],
  hoechstbetrag: Cents | null,
  tarifstellen: readonly UvTarifstelle[],
  anteile: (monat: number) => UvZuordnung["anteile"] | null,
  aufgezeichnet: number | null = null,
): UvVerteilung | null {
  const grenze = hoechstbetrag ?? Number.POSITIVE_INFINITY;
  const sortiert = [...monate].sort((a, b) => a.monat - b.monat);
  const bis = (i: number) =>
    Math.min(
      sortiert.slice(0, i).reduce((s, m) => s + m.entgelt, 0),
      grenze,
    );
  const jeMonat = sortiert.map((m, i) => monatsTeile(m, bis(i + 1) - bis(i), anteile(m.monat), tarifstellen));
  if (jeMonat.includes(null)) return null;
  const teile = jeMonat.flatMap((t) => t ?? []);
  const eigene = mitAufzeichnung(summen(teile.filter((t) => !t.vortrag)), aufgezeichnet);
  return { eigene, jahr: summen([...eigene, ...teile.filter((t) => t.vortrag)]) };
}

function summen(teile: readonly UvSumme[]): UvSumme[] {
  const je = new Map<string, UvSumme>();
  for (const { tarifstelle, entgelt, stunden } of teile) {
    const s = je.get(tarifstelle.id);
    je.set(tarifstelle.id, {
      tarifstelle,
      entgelt: (s?.entgelt ?? 0) + entgelt,
      stunden: stunden === null || s?.stunden === null ? null : (s?.stunden ?? 0) + stunden,
    });
  }
  return [...je.values()].sort((a, b) => a.tarifstelle.nummer.localeCompare(b.tarifstelle.nummer, "de", { numeric: true }));
}

/** Ersetzt gerechnete Stunden durch die aufgezeichneten des Jahres, verteilt wie die gerechneten oder das Entgelt */
function mitAufzeichnung(teile: UvSumme[], stunden: number | null): UvSumme[] {
  if (stunden === null) return teile;
  const bekannt = teile.every((t) => t.stunden !== null) && teile.some((t) => (t.stunden ?? 0) > 0);
  const verteilt = nachGewicht(
    stunden,
    teile.map((t) => (bekannt ? t.stunden! : t.entgelt)),
  );
  return teile.map((t, i) => ({ ...t, stunden: verteilt[i]! }));
}
