import type { Cents } from "@haben/core";

/* Zwei Abrechnungen Zeile für Zeile nebeneinander */

export interface VergleichZeile {
  key: string;
  label: string;
  alt: Cents | null;
  neu: Cents | null;
  differenz: Cents;
}

type Zeilen = readonly (readonly [label: string, betrag: Cents])[];

/** Gleiche Bezeichnungen zählen durch, etwa zwei Prämien im Monat */
const mitSchluessel = (zeilen: Zeilen) => {
  const gesehen = new Map<string, number>();
  return zeilen.map(([label, betrag]) => {
    const n = (gesehen.get(label) ?? 0) + 1;
    gesehen.set(label, n);
    return { key: `${label}#${n}`, label, betrag };
  });
};

/** Reihenfolge der neuen Abrechnung; was es nur in der alten gibt, steht hinter der Zeile, der es dort folgte */
export function vergleich(alt: Zeilen, neu: Zeilen): VergleichZeile[] {
  const [a, n] = [mitSchluessel(alt), mitSchluessel(neu)];
  const reihe = n.map((z) => z.key);
  for (const [i, z] of a.entries()) {
    if (reihe.includes(z.key)) continue;
    const vorher = a[i - 1];
    reihe.splice(vorher ? reihe.indexOf(vorher.key) + 1 : 0, 0, z.key);
  }
  return reihe.map((key) => {
    const [x, y] = [a.find((z) => z.key === key), n.find((z) => z.key === key)];
    return { key, label: (y ?? x)!.label, alt: x?.betrag ?? null, neu: y?.betrag ?? null, differenz: (y?.betrag ?? 0) - (x?.betrag ?? 0) };
  });
}
