import type { Cents } from "../money.ts";

/*
 * Größenklassen für Kapitalgesellschaften und Gesellschaften nach § 264a HGB, etwa die GmbH & Co. KG (§§ 267, 267a HGB in der Fassung für
 * Geschäftsjahre, die nach dem 31. Dezember 2023 beginnen). Eine Klasse gilt, wenn zwei der drei Merkmale an zwei Stichtagen in Folge
 * passen, nach der Gründung schon am ersten (§ 267 Abs. 4 HGB). Die Zahl der Arbeitnehmer im Jahresdurchschnitt (§ 267 Abs. 5 HGB)
 * steht nicht in den Büchern; sie entscheidet nur, wenn genau eines der beiden anderen Merkmale über der Grenze liegt.
 */

export type Groessenklasse = "kleinst" | "klein" | "mittel" | "gross";
export const GROESSENKLASSEN: Record<Groessenklasse, string> = {
  kleinst: "Kleinstgesellschaft",
  klein: "kleine Gesellschaft",
  mittel: "mittelgroße Gesellschaft",
  gross: "große Gesellschaft",
};

/** Höchstwerte je Klasse; darüber beginnt die nächste (§ 267a Abs. 1, § 267 Abs. 1 und 2 HGB) */
export const GRENZEN = {
  kleinst: { bilanzsumme: 450_000_00, umsatz: 900_000_00, arbeitnehmer: 10 },
  klein: { bilanzsumme: 7_500_000_00, umsatz: 15_000_000_00, arbeitnehmer: 50 },
  mittel: { bilanzsumme: 25_000_000_00, umsatz: 50_000_000_00, arbeitnehmer: 250 },
} as const satisfies Record<Exclude<Groessenklasse, "gross">, { bilanzsumme: Cents; umsatz: Cents; arbeitnehmer: number }>;

const FOLGE = ["kleinst", "klein", "mittel"] as const;

export interface Groessenmerkmale {
  bilanzsumme: Cents;
  umsatz: Cents;
  /** Im Jahresdurchschnitt; ohne Angabe bleibt offen, ob sie über der Grenze liegen */
  arbeitnehmer?: number | null;
}

/** Kleinste und größte mögliche Klasse, je nachdem, ob auch die Arbeitnehmer über der Grenze liegen */
export interface Einstufung {
  mindestens: Groessenklasse;
  hoechstens: Groessenklasse;
}

/** Nach den Merkmalen eines einzelnen Stichtags */
export function stichtagsklasse({ bilanzsumme, umsatz, arbeitnehmer }: Groessenmerkmale): Einstufung {
  const passt = (k: (typeof FOLGE)[number], ohneAngabe: boolean) =>
    Number(bilanzsumme > GRENZEN[k].bilanzsumme) +
      Number(umsatz > GRENZEN[k].umsatz) +
      Number(arbeitnehmer == null ? ohneAngabe : arbeitnehmer > GRENZEN[k].arbeitnehmer) <
    2;
  return { mindestens: FOLGE.find((k) => passt(k, false)) ?? "gross", hoechstens: FOLGE.find((k) => passt(k, true)) ?? "gross" };
}

const RANG: readonly Groessenklasse[] = ["kleinst", "klein", "mittel", "gross"];
const kleinere = (a: Groessenklasse, b: Groessenklasse) => (RANG.indexOf(a) <= RANG.indexOf(b) ? a : b);

/**
 * Klasse mit dem Vorjahr. Aufwärts wechselt sie erst nach zwei Stichtagen. Fällt das Jahr kleiner aus als das Vorjahr, kann noch
 * die größere gelten, dann bleibt beides möglich. `wechsel` sagt, dass die beiden Jahre verschieden ausfallen.
 */
export function groessenklasse(jahr: Groessenmerkmale, vorjahr: Groessenmerkmale | null): Einstufung & { wechsel: boolean } {
  const jetzt = stichtagsklasse(jahr);
  if (!vorjahr) return { ...jetzt, wechsel: false };
  const davor = stichtagsklasse(vorjahr);
  const kleiner = RANG.indexOf(jetzt.mindestens) < RANG.indexOf(davor.mindestens);
  return {
    mindestens: kleinere(jetzt.mindestens, davor.mindestens),
    hoechstens: kleiner ? davor.hoechstens : kleinere(jetzt.hoechstens, davor.hoechstens),
    wechsel: jetzt.mindestens !== davor.mindestens,
  };
}
