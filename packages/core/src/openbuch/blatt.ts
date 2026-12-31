import { z } from "zod";

/*
 * Feinheiten des Blatts in der Beleggestaltung: Folgeseiten, Spalten der Positionen, Schriftgrößen, Größe des Logos, Stelle der
 * Anschrift, Absender und die Ränder oben und unten. Ein Eintrag `blatt` in den Einstellungen des Markenprofils;
 * eigene Layouts bekommen alles über den Feldvertrag (packages/dokumente/src/openbuch/blatt.ts).
 */

/** Größte Datei für das Logo der Belege; das Firmenportal behält seine eigene Grenze (MAX_LOGO_BYTES) */
export const MAX_BELEGLOGO_BYTES = 2 * 1024 * 1024;

export const TABELLEN_SPALTEN = ["pos", "itemNumber", "gtin", "description", "quantity", "unitPrice", "discount", "vat", "net"] as const;
export type TabellenSpalte = (typeof TABELLEN_SPALTEN)[number];

export const SPALTEN_NAMEN: Record<TabellenSpalte, string> = {
  pos: "Pos.",
  itemNumber: "Art.-Nr.",
  gtin: "GTIN",
  description: "Beschreibung",
  quantity: "Menge",
  unitPrice: "Einzelpreis",
  discount: "Rabatt",
  vat: "USt",
  net: "Netto",
};

/** „Pos.“ steht immer links und der Betrag immer rechts außen: Darunter stehen Zwischensumme, Übertrag und Summen */
export const FESTE_SPALTEN: ReadonlySet<TabellenSpalte> = new Set(["pos", "net"]);

/** In der Reihenfolge auf dem Blatt; „tableHeader“ und „itemTitle“ stehen in der Tabelle und zählen ab deren Größe */
export const SCHRIFT_BEREICHE = ["sender", "recipient", "meta", "heading", "text", "table", "tableHeader", "itemTitle", "totals", "footer"] as const;
export type SchriftBereich = (typeof SCHRIFT_BEREICHE)[number];
export type SchriftSchnitt = "layout" | "normal" | "fett";

export type Seitenzahl = "rechts" | "mitte" | "aus";

/** Stelle des Logos neben oder unter dem Anschriftfeld statt oben im Briefkopf */
export type LogoAnschrift = "neben" | "unter";

export interface Blatt {
  /** Belegart, Nummer und Kunde über dem Text jeder Folgeseite */
  folgekopf: boolean;
  /** Übertrag unten und oben, wo die Tabelle auf die nächste Seite geht */
  uebertrag: boolean;
  /** Eine Position bricht nicht um, solange sie auf eine Seite passt */
  zusammenhalten: boolean;
  seitenzahl: Seitenzahl;
  /** Folgeseiten auf Seite 2 des Briefpapiers; nur bei einem PDF mit mindestens zwei Seiten */
  zweiteSeite: boolean;
  /** Kleine Absenderzeile über der Anschrift; ohne Briefpapier nur abwählbar, wenn die Fußzeile die Anschrift nennt */
  absenderzeile: boolean;
  /** Anschrift der Firma in der automatischen Fußzeile; ohne Briefpapier nur neben der Absenderzeile abwählbar */
  firmenanschrift: boolean;
  /** In ganzen mm von der Blattkante; null = wie im Layout */
  textAb: number | null;
  randUnten: number | null;
  randObenFolge: number | null;
  /** null = wie auf der ersten Seite */
  randUntenFolge: number | null;
  /** Spalten zwischen „Pos.“ und dem Betrag */
  spaltenFolge: TabellenSpalte[];
  /** Eigene Namen der Spalten, nur auf deutschen Belegen */
  spaltenNamen: Partial<Record<TabellenSpalte, string>>;
  einzelpreis: boolean;
  gtin: boolean;
  /** Rabatt in eigener Spalte statt als Satz unter der Bezeichnung */
  rabattSpalte: boolean;
  /** Größe des Logos in Prozent von „M“; null = S, M oder L */
  logoProzent: number | null;
  /** null = oben, an der Stelle aus logoPosition; Layouts mit Randspalte setzen es immer oben */
  logoAnschrift: LogoAnschrift | null;
  /** Größe in Prozent der Größe im Layout */
  schrift: Record<SchriftBereich, { groesse: number; schnitt: SchriftSchnitt }>;
  /** Stelle der Anschrift in ganzen mm von links und oben; null = 25 und 45 mm */
  anschriftLinks: number | null;
  anschriftOben: number | null;
}

const WIE_IM_LAYOUT = { groesse: 100, schnitt: "layout" } as const;

const VORGABE_FOLGE = TABELLEN_SPALTEN.filter((key) => !FESTE_SPALTEN.has(key));

export const DEFAULT_BLATT: Blatt = {
  folgekopf: true,
  uebertrag: true,
  zusammenhalten: true,
  seitenzahl: "rechts",
  zweiteSeite: false,
  absenderzeile: true,
  firmenanschrift: true,
  textAb: null,
  randUnten: null,
  randObenFolge: null,
  randUntenFolge: null,
  spaltenFolge: VORGABE_FOLGE,
  spaltenNamen: {},
  einzelpreis: true,
  gtin: false,
  rabattSpalte: false,
  logoProzent: null,
  logoAnschrift: null,
  schrift: Object.fromEntries(SCHRIFT_BEREICHE.map((bereich) => [bereich, WIE_IM_LAYOUT])) as Blatt["schrift"],
  anschriftLinks: null,
  anschriftOben: null,
};

/** Wird das Briefpapier entfernt, gilt wieder der Satzspiegel des Layouts */
export const BLATT_OHNE_BRIEFPAPIER = { zweiteSeite: false, textAb: null, randUnten: null, randObenFolge: null, randUntenFolge: null } satisfies Partial<Blatt>;

/** Jede Spalte genau einmal; was eine ältere Zeile nicht kennt, steht an seiner üblichen Stelle hinter der Spalte davor */
export function spaltenFolge(gespeichert: readonly string[]): TabellenSpalte[] {
  const folge = [...new Set(gespeichert)].filter((key): key is TabellenSpalte => VORGABE_FOLGE.includes(key as TabellenSpalte));
  for (const [i, key] of VORGABE_FOLGE.entries()) {
    if (folge.includes(key)) continue;
    const davor = i === 0 ? -1 : folge.indexOf(VORGABE_FOLGE[i - 1]!);
    folge.splice(davor + 1, 0, key);
  }
  return folge;
}

/** Vervollständigt ein gespeichertes Blatt um Angaben, die es beim Speichern noch nicht gab */
export function blattMitVorgaben(gespeichert: BlattInput | null | undefined): Blatt {
  return {
    ...DEFAULT_BLATT,
    ...(gespeichert as Partial<Blatt> | null | undefined),
    spaltenFolge: spaltenFolge(gespeichert?.spaltenFolge ?? VORGABE_FOLGE),
    schrift: { ...DEFAULT_BLATT.schrift, ...gespeichert?.schrift },
  };
}

/** Zulässige Werte der Zahlenfelder; `leer` nennt, was ohne Angabe gilt */
export const BLATT_GRENZEN = {
  textAb: { min: 98, max: 160, leer: 98 },
  randUnten: { min: 15, max: 100, leer: 34 },
  randObenFolge: { min: 10, max: 90, leer: 20 },
  randUntenFolge: { min: 15, max: 100, leer: 34 },
  logoProzent: { min: 30, max: 133, leer: 100 },
  anschriftLinks: { min: 15, max: 40, leer: 25 },
  anschriftOben: { min: 27, max: 52, leer: 45 },
} as const;
export type BlattZahl = keyof typeof BLATT_GRENZEN;

/** Auswahl in Schritten zu 5 %: Darunter ist die Schrift in den kleinen Zeilen nicht mehr zu lesen, darüber passt die Tabelle nicht mehr */
const SCHRIFT_GROESSEN: readonly number[] = [80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130];

/** Engere Grenzen: Absenderzeile und Fuß sind schon klein, und eine größere Anschrift passte nicht ins Fenster */
const SCHRIFT_GRENZEN: Partial<Record<SchriftBereich, { min: number; max: number }>> = {
  sender: { min: 90, max: 130 },
  recipient: { min: 85, max: 120 },
  tableHeader: { min: 85, max: 130 },
  itemTitle: { min: 85, max: 130 },
  footer: { min: 90, max: 130 },
};

export function schriftGroessen(bereich: SchriftBereich): readonly number[] {
  const { min, max } = SCHRIFT_GRENZEN[bereich] ?? { min: 80, max: 130 };
  return SCHRIFT_GROESSEN.filter((groesse) => groesse >= min && groesse <= max);
}

const einheit = (key: BlattZahl) => (key === "logoProzent" ? "\u00a0%" : "\u00a0mm");

/** Warum sich eine Zahl nicht verwenden lässt; null = in Ordnung oder leer */
export function blattFehler(blatt: Blatt, key: BlattZahl): string | null {
  const wert = blatt[key];
  if (wert === null) return null;
  const { min, max } = BLATT_GRENZEN[key];
  if (wert < min) return `Mindestens ${min}${einheit(key)}, oder lass das Feld leer.`;
  if (wert > max) return `Höchstens ${max}${einheit(key)}.`;
  // Typst kennt nur einen Rand für alle Seiten; auf der ersten lässt sich zusätzlich Platz freihalten, auf den folgenden nicht
  const erste = blatt.randUnten ?? BLATT_GRENZEN.randUnten.leer;
  if (key === "randUntenFolge" && wert > erste) return `Höchstens so viel wie auf der ersten Seite, ${erste}${einheit(key)}.`;
  return null;
}

/** Der Wert, wenn er gilt; Unzulässiges, etwa während der Eingabe neben der Vorschau, zählt wie leer */
export const blattZahl = (blatt: Blatt, key: BlattZahl): number | null => (blattFehler(blatt, key) === null ? blatt[key] : null);

/**
 * Fenster eines Umschlags nach DIN 5008, Form B: Das Anschriftfeld beginnt 45 mm von oben, das Fenster reicht von 20 bis
 * 110 mm. Die Anschrift ist 80 mm breit, zwischen Absenderzeile und Oberkante des Felds sind 6 mm Luft.
 */
export function stehtImFenster(blatt: Blatt): boolean {
  const links = blattZahl(blatt, "anschriftLinks") ?? BLATT_GRENZEN.anschriftLinks.leer;
  const oben = blattZahl(blatt, "anschriftOben") ?? BLATT_GRENZEN.anschriftOben.leer;
  return links >= 20 && links <= 30 && oben >= 39 && oben <= 46;
}

const zahl = z.number().int().min(0).max(999).nullable();
const schrift = z.object({ groesse: z.number(), schnitt: z.enum(["layout", "normal", "fett"]) });

const blattVollstaendig = z.object({
  folgekopf: z.boolean(),
  uebertrag: z.boolean(),
  zusammenhalten: z.boolean(),
  seitenzahl: z.enum(["rechts", "mitte", "aus"]),
  zweiteSeite: z.boolean(),
  absenderzeile: z.boolean(),
  firmenanschrift: z.boolean(),
  textAb: zahl,
  randUnten: zahl,
  randObenFolge: zahl,
  randUntenFolge: zahl,
  spaltenFolge: z.array(z.enum(TABELLEN_SPALTEN)).max(TABELLEN_SPALTEN.length),
  spaltenNamen: z.partialRecord(z.enum(TABELLEN_SPALTEN), z.string().trim().max(24)),
  einzelpreis: z.boolean(),
  gtin: z.boolean(),
  rabattSpalte: z.boolean(),
  logoProzent: zahl,
  logoAnschrift: z.enum(["neben", "unter"]).nullable(),
  // Ein älterer Stand nennt nur die Bereiche, die es damals gab
  schrift: z
    .partialRecord(z.enum(SCHRIFT_BEREICHE), schrift)
    .refine((wahl) => Object.entries(wahl).every(([bereich, wert]) => schriftGroessen(bereich as SchriftBereich).includes(wert.groesse))),
  anschriftLinks: zahl,
  anschriftOben: zahl,
}) satisfies z.ZodType<Omit<Blatt, "schrift">>;

/** Eingabe aus Einstellungen und Vorschau: nur, was sich ändert; ob die Zahlen passen, prüft blattFehler erst beim Speichern */
export const blattSchema = blattVollstaendig.partial();
export type BlattInput = z.infer<typeof blattSchema>;
