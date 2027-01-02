import type { Cents } from "@haben/core";
import type { MovementKind } from "../importvertrag/types.ts";

/*
 * Anbieter von Firmenkarten (Pleo, Pliant) sagen nicht überall, in welche Richtung eine Buchung geht. Richter ist das Guthaben: Was
 * zwischen zwei Ständen dazukam, muss ihren Unterschied ergeben. Tut es das unter genau einer Lesart, ist sie belegt und gilt auch für
 * ältere Buchungen. Passt keine oder passen zwei, warten alle Buchungen dazwischen, bis ein Mensch sie entscheidet oder das Guthaben es
 * beim nächsten Abruf zeigt.
 */

/** minus: Abgänge kommen mit Minus; plus: Abgänge ohne, Eingänge mit Minus; art: Die Art sagt die Richtung, ein Minus kehrt sie um */
export const LESARTEN = ["minus", "plus", "art"] as const;
export type Lesart = (typeof LESARTEN)[number];

/** Was die Art der Buchung bewegt: 1 ins Guthaben, -1 hinaus, 0 beschreibt der Anbieter nicht */
export type Richtung = 1 | -1 | 0;

/** Woran die Richtung eines Betrags hängt */
export interface Nennung {
  id: string;
  /** Betrag mit dem Vorzeichen des Anbieters; null, wenn er keinen in Euro nennt */
  genannt: Cents | null;
  richtung: Richtung;
  /** Kommt Geld unter derselben Art auch zurück? */
  umkehrbar: boolean;
}

/** Eine Buchung, wie der Anbieter sie nennt */
export interface KartenBuchung extends Nennung {
  /** Deutscher Kalendertag; null, wenn der Anbieter keinen nennt */
  tag: string | null;
  name: string;
  /** Was die Buchung am Guthaben änderte; null, wenn der Anbieter es nicht zu jeder Buchung sagt */
  bewegt: Cents | null;
  /** Kosten, die das Guthaben neben dem Betrag senkten, ohne Vorzeichen */
  gebuehr: Cents;
  /** Was an dieser Buchung nicht stimmt oder unbekannt ist; sonst leer */
  hinweis: string;
  /** Was im Konto steht, wenn Geld hereinkommt (positiv) oder hinausgeht */
  als: (betrag: Cents) => { kind: MovementKind; text: string };
}

/** Wirkung auf das Guthaben unter einer Lesart, Eingang positiv; null, wenn sie nichts darüber sagt */
export function wirkung({ genannt, richtung }: Nennung, lesart: Lesart): Cents | null {
  if (genannt === null) return null;
  if (lesart === "art") return richtung === 0 ? null : richtung * genannt;
  return lesart === "minus" ? genannt : 0 - genannt;
}

/** Was eine belegte Lesart über eine Buchung sagt, zu der kein Guthaben vorliegt; null, wenn sie offen bleibt */
export function nachLesart(b: Nennung, lesart: Lesart, vorzeichen: boolean): Cents | null {
  const betrag = wirkung(b, lesart);
  if (betrag === null) return null;
  // Kommt nie ein Minus vor, sieht eine Erstattung aus wie ein Kauf
  if (lesart === "art") return b.umkehrbar && !vorzeichen ? null : betrag;
  return b.richtung !== 0 && !b.umkehrbar && Math.sign(betrag) !== b.richtung ? null : betrag;
}

/** Was die Buchungen zusammen ergeben; null, wenn von einer der Betrag fehlt */
const summe = (buchungen: readonly Nennung[], lesart: Lesart): Cents | null =>
  buchungen.reduce<Cents | null>((s, b) => {
    const betrag = wirkung(b, lesart);
    return s === null || betrag === null ? null : s + betrag;
  }, 0);

export interface KartenLage {
  /** Was nach den bisherigen Abrufen noch möglich ist; eine allein ist belegt */
  lesarten: readonly Lesart[];
  /** Nannte der Anbieter schon einen Betrag mit Minus? Sonst könnte ein Eingang auch eine Erstattung ohne Vorzeichen sein */
  vorzeichen: boolean;
  /** Was Menschen entschieden haben: Betrag im Konto, 0 heißt nicht übernehmen */
  antworten: ReadonlyMap<string, Cents>;
}

export interface KartenAbschnitte {
  /** Waren im ersten bekannten Guthaben schon enthalten: Dafür gibt es keinen Stand davor */
  erste: readonly KartenBuchung[];
  /** Warten seit einem früheren Abruf */
  offene: readonly KartenBuchung[];
  /** Kamen mit diesem Abruf dazu */
  neue: readonly KartenBuchung[];
  /** Was die offenen am Guthaben erklären müssen und was alle zusammen; null, wenn der Anbieter keines nennt */
  unterschied: { offene: Cents; alle: Cents } | null;
}

export interface KartenErgebnis {
  lesarten: readonly Lesart[];
  /** Was im Konto stehen soll; eine Buchung, die hier fehlt, wartet */
  betraege: ReadonlyMap<string, Cents>;
  /** Davon zählte nur die Antwort; `true`, wenn sie zum Guthaben passt */
  beantwortet: ReadonlyMap<string, boolean>;
}

/** Nennt der Anbieter das Guthaben nach jeder Buchung, belegt es Betrag und Richtung allein */
function amGuthaben({ genannt, bewegt, gebuehr }: KartenBuchung): Cents | null {
  if (bewegt === null || !genannt) return null;
  return Math.abs(bewegt + gebuehr) === Math.abs(genannt) ? bewegt + gebuehr : null;
}

/** Entscheidet, was ins Konto kommt. Das Guthaben geht vor; die Antwort eines Menschen zählt, wo es nichts belegt */
export function entscheideKarten({ erste, offene, neue, unterschied }: KartenAbschnitte, lage: KartenLage): KartenErgebnis {
  const betraege = new Map<string, Cents>();
  const beantwortet = new Map<string, boolean>();
  const nachAntwort = (b: KartenBuchung, betrag: Cents, passt: boolean) => {
    betraege.set(b.id, betrag);
    beantwortet.set(b.id, passt);
  };
  // let: mit jedem Abschnitt, den das Guthaben belegt, bleiben weniger Lesarten
  let lesarten = lage.lesarten;
  /** Engt die Lesarten ein. Aus einer Art, die der Anbieter nicht beschreibt, folgt dabei nichts für die übrigen */
  const lerne = (buchungen: readonly KartenBuchung[], passend: readonly Lesart[]) => {
    const moeglich = lesarten.filter((l) => passend.includes(l) || (l === "art" && !lage.vorzeichen));
    if (moeglich.length > 0 && buchungen.some((b) => b.richtung !== 0)) lesarten = moeglich;
  };
  /** Gibt die Lesarten zurück, die passen, wenn es keine der bisher möglichen ist */
  const pruefe = (buchungen: readonly KartenBuchung[], ziel: Cents): readonly Lesart[] => {
    const passend = LESARTEN.filter((l) => summe(buchungen, l) === ziel);
    if (buchungen.length === 0 || passend.length === 0 || buchungen.some((b) => betraege.has(b.id))) return [];
    const [lesart, ...weitere] = lesarten.filter((l) => passend.includes(l));
    lerne(buchungen, passend);
    // Ohne jedes Minus sieht eine Erstattung aus wie ein Kauf und widerspricht der Art nicht
    if (!lesart) return buchungen.some((b) => b.richtung !== 0) && (lage.vorzeichen || !lesarten.includes("art")) ? passend : [];
    if (weitere.every((l) => buchungen.every((b) => wirkung(b, l) === wirkung(b, lesart)))) for (const b of buchungen) betraege.set(b.id, wirkung(b, lesart)!);
    return [];
  };

  for (const b of [...erste, ...offene, ...neue].filter((x) => x.bewegt !== null)) {
    const [belegt, antwort] = [amGuthaben(b), lage.antworten.get(b.id)];
    if (antwort !== undefined && (antwort === 0 || belegt === null)) nachAntwort(b, antwort, antwort === b.bewegt);
    else if (belegt !== null) betraege.set(b.id, belegt);
    if (belegt !== null)
      lerne(
        [b],
        LESARTEN.filter((l) => wirkung(b, l) === belegt),
      );
  }

  const ohneStand = (liste: readonly KartenBuchung[]) => liste.filter((b) => b.bewegt === null);
  const [alte, dazu] = [ohneStand(offene), ohneStand(neue)];
  // let: Widersprechen zwei Abschnitte der belegten Lesart gleich, gilt beim nächsten Abruf ihre
  let danach: readonly Lesart[] = [];
  if (unterschied) {
    const gegen = [pruefe(alte, unterschied.offene), pruefe(dazu, unterschied.alle - unterschied.offene)] as const;
    danach = gegen[0].filter((l) => gegen[1].includes(l));
    pruefe([...alte, ...dazu], unterschied.alle);
    // Ein Abschnitt kommt ganz oder gar nicht: Erst wenn zu jeder Buchung eine Entscheidung vorliegt, gilt sie
    const offen = alte.filter((b) => !betraege.has(b.id));
    const antworten = offen.flatMap((b) => lage.antworten.get(b.id) ?? []);
    const passt = antworten.reduce((s, a) => s + a, 0) === unterschied.offene;
    if (antworten.length === offen.length) for (const b of offen) nachAntwort(b, lage.antworten.get(b.id)!, passt);
  }
  const belegt = lesarten.length === 1 ? lesarten[0]! : null;
  for (const b of [...ohneStand(erste), ...(unterschied ? [] : [...alte, ...dazu])]) {
    const antwort = lage.antworten.get(b.id);
    const gelesen = antwort === 0 || belegt === null ? null : nachLesart(b, belegt, lage.vorzeichen);
    if (gelesen !== null) betraege.set(b.id, gelesen);
    else if (antwort !== undefined) nachAntwort(b, antwort, false);
  }
  return { lesarten: danach.length > 0 ? danach : lesarten, betraege, beantwortet };
}

/**
 * Vorschlag für wartende Buchungen nach der Lesart, unter der die meisten Arten so gehen, wie der Anbieter sie beschreibt. Sind es
 * mehrere, gibt es nur einen, wo sie dasselbe sagen. Fehlt allein ein Betrag, ergibt ihn der Unterschied im Guthaben
 */
export function schlageVor(buchungen: readonly Nennung[], lesarten: readonly Lesart[], unterschied: Cents | null): Map<string, Cents> {
  const treffer = (l: Lesart) => buchungen.filter((b) => b.richtung !== 0 && Math.sign(wirkung(b, l) ?? 0) === b.richtung).length;
  const meiste = Math.max(...lesarten.map(treffer));
  const beste = lesarten.filter((l) => treffer(l) === meiste);
  const vorschlag = new Map<string, Cents>();
  for (const b of buchungen) {
    const [betrag = null, ...andere] = new Set(beste.map((l) => wirkung(b, l)));
    if (betrag !== null && andere.length === 0 && (b.richtung !== 0 || lesarten.length === 1)) vorschlag.set(b.id, betrag);
  }
  const offen = buchungen.filter((b) => !vorschlag.has(b.id));
  if (unterschied !== null && offen.length === 1 && offen[0]!.genannt === null)
    vorschlag.set(offen[0]!.id, unterschied - [...vorschlag.values()].reduce((s, b) => s + b, 0));
  return vorschlag;
}

/** Die ersten `anzahl` Zeichen, ohne ein Zeichen aus zwei Hälften zu trennen */
export const gekuerzt = (text: string, anzahl: number) => (text.length <= anzahl ? text : [...text].slice(0, anzahl).join(""));

/** Betrag in einer anderen Währung als Euro, aus deren kleinster Einheit; leer bei Euro */
export function fremdbetrag(waehrung: string, kleinste: number): string {
  if (waehrung === "EUR" || !/^[A-Z]{3}$/.test(waehrung)) return "";
  const format = new Intl.NumberFormat("de-DE", { style: "currency", currency: waehrung, currencyDisplay: "code" });
  return format.format(Math.abs(kleinste) / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
