import type { Cents } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";

/*
 * Anbieter von Firmenkarten (Pleo, Pliant) sagen nicht überall, in welche Richtung eine Buchung geht. OpenBuch rät es nicht: Jede
 * Richtung braucht einen Beleg, und ohne ihn wartet die Buchung sichtbar auf eine Antwort. Belege sind die beschriebene Art der
 * Buchung, der Unterschied im Guthaben und die Antwort eines Menschen; dem Guthaben widerspricht keine Antwort.
 */

/** minus: Abgänge kommen mit Minus; plus: Abgänge kommen ohne, Eingänge mit Minus; ohne: kein Betrag trägt ein Vorzeichen */
export const LESARTEN = ["minus", "plus", "ohne"] as const;
export type Lesart = (typeof LESARTEN)[number];

/** Was die Art der Buchung bewegt: 1 ins Guthaben, -1 hinaus, 0 sagt der Anbieter nicht */
export type Richtung = 1 | -1 | 0;

/** Eine Buchung, wie der Anbieter sie nennt, mit dem, was über ihre Richtung bekannt ist */
export interface KartenBuchung {
  id: string;
  /** Deutscher Kalendertag; null, wenn der Anbieter keinen nennt */
  tag: string | null;
  name: string;
  /** Art beim Anbieter mit dem Vorzeichen des Betrags; daran hängt eine Antwort zur Art (`artSchluessel`) */
  art: string;
  /** Betrag mit dem Vorzeichen des Anbieters; null, wenn er keinen in Euro nennt */
  genannt: Cents | null;
  richtung: Richtung;
  /** Die Art nennt nur den üblichen Weg: Ein Kauf geht hinaus, seine Erstattung kommt unter derselben Art zurück */
  umkehrbar?: boolean;
  /** OpenBuch kennt die Art nicht */
  unbekannt?: boolean;
  /** Name der Art für Fragen und Meldungen */
  bezeichnung: string;
  /** Was im Konto steht, wenn Geld hereinkommt (positiv) oder hinausgeht */
  als: (betrag: Cents) => { kind: MovementKind; text: string };
}

export const artSchluessel = (art: string, betrag: Cents) => `${art} ${betrag < 0 ? "mit Minus" : "ohne Minus"}`;

/**
 * Womit die Richtung belegt ist: mit der beschriebenen Art, mit dem Guthaben, mit der bestätigten Lesart aller Beträge oder mit der
 * Antwort zu dieser Art oder Buchung
 */
export const KARTENBELEGE = ["art", "guthaben", "lesart", "antwort"] as const;
export type Kartenbeleg = (typeof KARTENBELEGE)[number];

/**
 * Was eine Buchung ohne Beleg braucht: die Lesart aller Beträge, eine Richtung für ihre Art, eine für sie allein, die Zustimmung zu dem,
 * was das Guthaben zeigt, oder den Eintrag von Hand
 */
export const WARTEGRUENDE = ["lesart", "art", "einzeln", "guthaben", "hand"] as const;
export type Wartegrund = (typeof WARTEGRUENDE)[number];

/** 1 Geld rein, -1 Geld raus, 0 nicht übernehmen */
export type Antwort = Richtung;

export type Entscheidung =
  | { ergebnis: "gebucht"; beleg: Kartenbeleg; betrag: Cents; gebuehr: Cents }
  | { ergebnis: "ausgelassen"; grund: string }
  | { ergebnis: "wartet"; braucht: Wartegrund; grund: string; unterschied?: Cents };

/** Was OpenBuch zu einem Konto schon weiß */
export interface KartenWissen {
  antworten: Readonly<Record<string, Antwort>>;
  /** Antworten zu einzelnen Buchungen; `unterschied` ist, was das Guthaben dabei zeigte */
  einzeln: ReadonlyMap<string, { richtung: Antwort; unterschied: Cents | null }>;
  /** Schon im Konto, mit dem Betrag dort: Ihre Richtung steht fest, bis jemand sie umdreht */
  uebernommen: ReadonlyMap<string, Cents>;
}

export const AUSGELASSEN = "Nach deiner Antwort lässt OpenBuch diese Buchung aus.";

/** Gehört die Richtung allein zur Art? Dann ändert keine Lesart etwas daran */
export const festeArt = ({ richtung, umkehrbar }: Pick<KartenBuchung, "richtung" | "umkehrbar">) => richtung !== 0 && !umkehrbar;

/** Wirkung auf das Guthaben, Eingang positiv; null, wenn Betrag und Art sich unter dieser Lesart widersprechen oder nichts sagen */
export function wirkung({ genannt, richtung, umkehrbar }: Pick<KartenBuchung, "genannt" | "richtung" | "umkehrbar">, lesart: Lesart): Cents | null {
  if (genannt === null) return null;
  if (lesart === "ohne") return genannt < 0 || richtung === 0 ? null : richtung * genannt;
  const gelesen = lesart === "minus" ? genannt : 0 - genannt;
  return festeArt({ richtung, umkehrbar }) && Math.sign(gelesen) !== richtung ? null : gelesen;
}

/** Wie viele Buchungen gegen eine Lesart sprechen: Ihre Art nennt die andere Richtung, oder ein Minus kommt vor, wo es keins gäbe */
export const dagegen = (buchungen: readonly KartenBuchung[], lesart: Lesart): number =>
  buchungen.filter((b) => b.genannt !== null && wirkung(b, lesart) === null && (festeArt(b) || b.genannt < 0)).length;

const kaeufeHerein = (buchungen: readonly KartenBuchung[], lesart: Lesart) => buchungen.filter((b) => b.umkehrbar && (wirkung(b, lesart) ?? 0) > 0).length;

/** Lassen die Arten der Buchungen nur diese Lesart zu? */
export const lesartBelegt = (buchungen: readonly KartenBuchung[], lesart: Lesart): boolean =>
  LESARTEN.every((l) => (dagegen(buchungen, l) === 0) === (l === lesart));

/** Mögliche Lesarten, die mit den wenigsten Widersprüchen zuerst; bei Gleichstand die, unter der die meisten Käufe hinausgehen */
export function moeglicheLesarten(buchungen: readonly KartenBuchung[]): Lesart[] {
  const ohneMinus = buchungen.every((b) => (b.genannt ?? 0) >= 0);
  const punkte = (l: Lesart) => dagegen(buchungen, l) * (buchungen.length + 1) + kaeufeHerein(buchungen, l);
  return LESARTEN.filter((l) => l !== "ohne" || ohneMinus).toSorted((a, b) => punkte(a) - punkte(b));
}

/** Eine Zeile der Rückfrage: So stünde die Buchung im Konto */
export interface KartenZeile {
  id: string;
  tag: string;
  name: string;
  text: string;
  betrag: Cents;
  /** Was die Bestätigung außer der Lesart beantwortet: eine Art, zu der der Anbieter keine Richtung nennt, oder diese Buchung allein */
  art?: string;
  einzeln?: true;
}

/** Frage an den Menschen, wie die Beträge eines Anbieters zu lesen sind */
export interface KartenFrage {
  /** Alle möglichen Antworten, die wahrscheinlichste zuerst */
  antworten: {
    lesart: Lesart;
    zeilen: KartenZeile[];
    /** So viele der gezeigten Buchungen sprechen nach ihrer Art dagegen */
    dagegen: number;
    /** Nach so vielen fragt OpenBuch danach noch einzeln, weil diese Antwort ihre Richtung offen lässt */
    danachOffen: number;
  }[];
  /** Arten mit fester Richtung oder das Guthaben legen die erste Antwort nahe. Ohne sie ist keine vorausgewählt */
  vorausgewaehlt: boolean;
  /** Diese Lesart lassen die Arten der Buchungen als einzige zu */
  belegt: Lesart | null;
  /** Warum OpenBuch wieder fragt; sonst leer */
  anlass: string;
}

/** So viele Buchungen zeigt die Frage */
const GEZEIGT = 30;
/** So viele je Art gehen den übrigen vor, damit ein Beleg oder ein anderes Vorzeichen nicht unter vielen Käufen verschwindet */
const JE_ART = 3;
/** Ohne Vorzeichen zählt die Bestätigung nur für gezeigte Buchungen */
const HOECHSTENS = 500;

const neuesteZuerst = (a: KartenBuchung, b: KartenBuchung) => b.tag!.localeCompare(a.tag!);

function auswahl(buchungen: readonly KartenBuchung[]): KartenBuchung[] {
  const jeArt = new Map<string, KartenBuchung[]>();
  for (const b of buchungen) jeArt.set(b.art, [...(jeArt.get(b.art) ?? []), b]);
  const vorn = [...jeArt.values()].flatMap((liste) => liste.slice(0, JE_ART));
  return [...new Set([...vorn, ...buchungen])].slice(0, Math.max(GEZEIGT, vorn.length));
}

const zeile = (b: KartenBuchung, lesart: Lesart): KartenZeile[] => {
  const betrag = wirkung(b, lesart);
  if (betrag === null) return [];
  const merke = festeArt(b) ? {} : lesart === "ohne" ? { einzeln: true as const } : b.richtung === 0 ? { art: b.art } : {};
  return [{ id: b.id, tag: b.tag!, name: b.name, text: b.als(betrag).text, betrag, ...merke }];
};

export interface FrageGrund {
  /** Warum OpenBuch wieder fragt; leer beim ersten Mal */
  anlass: string;
  /** Was das Guthaben noch zulässt */
  nur: readonly Lesart[];
}

/**
 * Frage zu diesen Buchungen; null, wenn keine dabei ist, deren Betrag und Tag sich lesen lassen. Was seit dem letzten Abruf dazukam
 * (`neu`), belegt ohne Vorzeichen das Guthaben oder eine eigene Antwort, nicht diese Bestätigung
 */
export function kartenFrage(
  buchungen: readonly KartenBuchung[],
  { anlass, nur }: FrageGrund = { anlass: "", nur: LESARTEN },
  neu: ReadonlySet<string> = new Set(),
): KartenFrage | null {
  const lesbar = buchungen.filter((b) => b.genannt !== null && b.tag !== null).toSorted(neuesteZuerst);
  if (lesbar.length === 0) return null;
  const gezeigt = new Set(auswahl(lesbar));
  const offene = new Set(lesbar.filter((b) => !festeArt(b) && !neu.has(b.id)).slice(0, HOECHSTENS));
  const fuer = (lesart: Lesart) => {
    const liste = lesart === "ohne" ? lesbar.filter((b) => offene.has(b) || (festeArt(b) && gezeigt.has(b))) : [...gezeigt].toSorted(neuesteZuerst);
    const zeilen = liste.flatMap((b) => zeile(b, lesart));
    const danachOffen = lesart === "ohne" ? lesbar.filter((b) => !festeArt(b)).length - zeilen.filter((z) => z.einzeln).length : 0;
    return { lesart, zeilen, dagegen: dagegen([...gezeigt], lesart), danachOffen };
  };
  const moeglich = moeglicheLesarten(lesbar).filter((l) => nur.includes(l));
  const [erste, ...andere] = moeglich;
  const naheliegend = erste !== undefined && andere.every((l) => dagegen(lesbar, l) > dagegen(lesbar, erste));
  return { antworten: moeglich.map(fuer), vorausgewaehlt: naheliegend, belegt: LESARTEN.find((l) => lesartBelegt(lesbar, l)) ?? null, anlass };
}

/** Die ersten `anzahl` Zeichen, ohne ein Zeichen aus zwei Hälften zu trennen */
export const gekuerzt = (text: string, anzahl: number) => (text.length <= anzahl ? text : [...text].slice(0, anzahl).join(""));

/** Betrag in einer anderen Währung als Euro, aus deren kleinster Einheit; leer bei Euro */
export function fremdbetrag(waehrung: string, kleinste: number): string {
  if (waehrung === "EUR" || !/^[A-Z]{3}$/.test(waehrung)) return "";
  const format = new Intl.NumberFormat("de-DE", { style: "currency", currency: waehrung, currencyDisplay: "code" });
  return format.format(Math.abs(kleinste) / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
