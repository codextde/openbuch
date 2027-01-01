import type { Cents } from "@haben/core";

/*
 * Anbieter von Firmenkarten (Pleo, Pliant) sagen nicht überall, welches Vorzeichen ein Abgang trägt. OpenBuch rät es nicht: Es liest
 * die Beträge auf jede mögliche Weise, schlägt die vor, zu der die Arten der Buchungen passen, und fragt einmal nach.
 */

/** minus: Abgänge kommen mit Minus; plus: Abgänge kommen ohne, Eingänge mit Minus; ohne: kein Betrag trägt ein Vorzeichen, die Art entscheidet */
export const LESARTEN = ["minus", "plus", "ohne"] as const;
export type Lesart = (typeof LESARTEN)[number];

/** Was die Art der Buchung bewegt: 1 ins Guthaben, -1 hinaus, 0 sagt der Anbieter nicht */
export type Richtung = 1 | -1 | 0;

export interface KartenBetrag {
  /** Wie der Anbieter ihn nennt */
  betrag: Cents;
  richtung: Richtung;
  /** Die Art nennt nur den üblichen Weg: Ein Kauf geht hinaus, seine Erstattung kommt unter derselben Art zurück */
  umkehrbar?: boolean;
}

/** Wirkung auf das Guthaben, Eingang positiv; null, wenn Betrag und Art sich unter dieser Lesart widersprechen */
export function wirkung({ betrag, richtung, umkehrbar }: KartenBetrag, lesart: Lesart): Cents | null {
  if (lesart === "ohne") return betrag < 0 || richtung === 0 ? null : richtung * betrag;
  const gelesen = lesart === "minus" ? betrag : 0 - betrag;
  return richtung === 0 || umkehrbar || Math.sign(gelesen) === richtung ? gelesen : null;
}

/** Wie schlecht eine Lesart zu den Arten passt: Beträge gegen ihre Art, Käufe als Eingang, und was sie gar nicht einordnet */
function wertung(betraege: readonly KartenBetrag[], lesart: Lesart) {
  const offen = betraege.filter((b) => wirkung(b, lesart) === null);
  const gegenDieArt = offen.filter((b) => b.richtung !== 0 || b.betrag < 0).length;
  return { gegenDieArt, kaeufeHerein: betraege.filter((b) => b.umkehrbar && (wirkung(b, lesart) ?? 0) > 0).length, offen: offen.length };
}

/** Die Lesart mit den wenigsten Widersprüchen; bei Gleichstand die, unter der die meisten Käufe hinausgehen */
export function lesartVorschlag(betraege: readonly KartenBetrag[]): Lesart {
  const punkte = (l: Lesart) => {
    const { gegenDieArt, kaeufeHerein, offen } = wertung(betraege, l);
    const stelle = betraege.length + 1;
    return (gegenDieArt * stelle + kaeufeHerein) * stelle + offen;
  };
  return LESARTEN.reduce((beste, l) => (punkte(l) < punkte(beste) ? l : beste));
}

/** Die umgekehrte Lesart, wenn die Arten der Buchungen sie genauso zulassen; null, wenn sie die Richtung schon belegen */
function gegenteil(betraege: readonly KartenBetrag[], lesart: Lesart): Lesart | null {
  if (lesart === "ohne") return null;
  const andere = lesart === "minus" ? "plus" : "minus";
  return wertung(betraege, andere).gegenDieArt > wertung(betraege, lesart).gegenDieArt ? null : andere;
}

/**
 * Passt eine andere Lesart besser zu diesen Buchungen als die bestätigte? Dann war die Antwort falsch. Eine einzelne unpassende
 * Buchung reicht nicht, wenn dafür die Käufe zu Eingängen würden.
 */
export function lesartWiderlegt(betraege: readonly KartenBetrag[], bestaetigt: Lesart): boolean {
  const jetzt = wertung(betraege, bestaetigt);
  return LESARTEN.map((l) => wertung(betraege, l)).some((w) => w.gegenDieArt < jetzt.gegenDieArt && w.kaeufeHerein <= jetzt.kaeufeHerein);
}

/** Eine Zeile der Rückfrage: So läse OpenBuch die Buchung */
export interface KartenZeile {
  tag: string;
  name: string;
  text: string;
  betrag: Cents;
}

/** Rückfrage an den Menschen, bevor die erste Buchung übernommen wird */
export interface KartenFrage {
  vorschlag: Lesart;
  zeilen: KartenZeile[];
  /** Dieselben Buchungen andersherum gelesen; null, wenn ihre Arten die Richtung schon belegen */
  gegenteil: { lesart: Lesart; zeilen: KartenZeile[] } | null;
  /** So viele der neuesten Buchungen lassen sich unter dem Vorschlag nicht einordnen; sie bleiben später sichtbar draußen */
  ohneRichtung: number;
  /** Warum OpenBuch fragt, wenn es schon einmal eine Antwort hatte; sonst leer */
  anlass: string;
}

/** Rückfrage aus den neuesten Buchungen; `zeile` beschriftet eine Buchung mit dem Betrag, den die Lesart ergibt. null ohne Buchungen */
export function kartenFrage<T extends { karte: KartenBetrag }>(
  buchungen: readonly T[],
  zeile: (buchung: T, betrag: Cents) => KartenZeile,
  anlass = "",
): KartenFrage | null {
  if (buchungen.length === 0) return null;
  const betraege = buchungen.map((b) => b.karte);
  const zeilen = (lesart: Lesart) =>
    buchungen.flatMap((b) => {
      const betrag = wirkung(b.karte, lesart);
      return betrag === null ? [] : [zeile(b, betrag)];
    });
  const vorschlag = lesartVorschlag(betraege);
  const andere = gegenteil(betraege, vorschlag);
  const gezeigt = zeilen(vorschlag);
  return {
    vorschlag,
    zeilen: gezeigt,
    gegenteil: andere && { lesart: andere, zeilen: zeilen(andere) },
    ohneRichtung: buchungen.length - gezeigt.length,
    anlass,
  };
}

/** Betrag in einer anderen Währung als Euro, aus deren kleinster Einheit; leer bei Euro */
export function fremdbetrag(waehrung: string, kleinste: number): string {
  if (waehrung === "EUR" || !/^[A-Z]{3}$/.test(waehrung)) return "";
  const format = new Intl.NumberFormat("de-DE", { style: "currency", currency: waehrung, currencyDisplay: "code" });
  return format.format(Math.abs(kleinste) / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
