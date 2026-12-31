import { ACCOUNTS, EXPENSE_CATEGORIES, type ExpenseCategory, hatEigenschaft, type Kontenrahmen, kategorienMit } from "../kontenplan.ts";
import type { DarlehenLaufzeit } from "../darlehen.ts";
import { type Cents, formatEuro, roundHalfAwayFromZero } from "../money.ts";
import { side, type PostingLine } from "../posting.ts";
import { isGmbhOderUg, type Rechtsform } from "../rechtsform.ts";
import { openbuchKonto } from "./konten.ts";
import { kalendertage } from "./reisekosten/verpflegung.ts";

/*
 * Sonstige Posten (docs/sonstige-posten.md): was außerhalb von Rechnungen und Belegen offen ist. Der Bestand zählt wie das Geld auf dem
 * Bankkonto: Ein Eingang erhöht ihn, ein Ausgang mindert ihn. Positiv schuldet der Betrieb den Betrag, negativ bekommt er ihn.
 *
 * Keiner dieser Posten wirkt auf den Gewinn: Kautionen und Darlehen sind zurückzuzahlen, durchlaufende Posten gehören jemand anderem
 * (§ 4 Abs. 3 Satz 2 EStG, § 10 Abs. 1 Satz 4 UStG). Gewinn ändern nur Zinsen und das, was von einer Kaution einbehalten wird.
 */

export interface PostenArtAngaben {
  label: string;
  /** Kurzer Satz für die Auswahl */
  hilfe: string;
  /** Wofür die Firma den Posten hat: Sie schuldet, sie bekommt, oder je nachdem, wer zuerst zahlt */
  seite: "verbindlichkeit" | "forderung" | "beide";
  /** Nur GmbH und UG, oder nur wer bilanziert */
  nur: "kapital" | "bilanz" | null;
  zinsen: boolean;
}

export const POSTEN_ARTEN = {
  reisekosten: { label: "Reisekosten an Mitarbeiter", hilfe: "", seite: "verbindlichkeit", nur: null, zinsen: false },
  kautionErhalten: {
    label: "Kaution erhalten",
    hilfe: "Du hältst Geld als Sicherheit, etwa von einem Mieter, und zahlst es zurück.",
    seite: "verbindlichkeit",
    nur: null,
    zinsen: false,
  },
  kautionGezahlt: {
    label: "Kaution gezahlt",
    hilfe: "Du hast eine Sicherheit hinterlegt, etwa für Büro oder Leihgerät, und bekommst sie zurück.",
    seite: "forderung",
    nur: null,
    zinsen: false,
  },
  durchlaufend: {
    label: "Durchlaufender Posten",
    hilfe: "Geld, das du im Namen und für Rechnung eines anderen einnimmst oder zahlst, etwa Gerichtskosten für einen Mandanten.",
    seite: "beide",
    nur: null,
    zinsen: false,
  },
  darlehenGegeben: {
    label: "Darlehen gegeben",
    hilfe: "Der Betrieb hat Geld verliehen und bekommt es zurück.",
    seite: "forderung",
    nur: null,
    zinsen: true,
  },
  gesellschafterdarlehen: {
    label: "Darlehen vom Gesellschafter",
    hilfe: "Ein Gesellschafter leiht der Gesellschaft Geld mit eigenem Vertrag.",
    seite: "verbindlichkeit",
    nur: "kapital",
    zinsen: true,
  },
  gesellschafterforderung: {
    label: "Darlehen an Gesellschafter",
    hilfe: "Die Gesellschaft leiht einem Gesellschafter Geld.",
    seite: "forderung",
    nur: "kapital",
    zinsen: true,
  },
  stilleBeteiligung: {
    label: "Einlage eines stillen Gesellschafters",
    hilfe: "Jemand beteiligt sich mit Geld an deinem Betrieb und bekommt dafür einen Teil vom Gewinn; nach außen bleibst du allein.",
    seite: "verbindlichkeit",
    nur: "bilanz",
    zinsen: true,
  },
  anzahlung: {
    label: "Anzahlung ohne Rechnung",
    hilfe: "Du hast vor der Leistung gezahlt und noch keine Rechnung bekommen.",
    seite: "forderung",
    nur: "bilanz",
    zinsen: false,
  },
  rueckforderung: {
    label: "Rückforderung an Lieferanten",
    hilfe: "Du hast doppelt oder zu viel gezahlt und bekommst das Geld zurück.",
    seite: "forderung",
    nur: null,
    zinsen: false,
  },
} as const satisfies Record<string, PostenArtAngaben>;

export type PostenArt = keyof typeof POSTEN_ARTEN;

export const POSTEN_ART_KEYS = Object.keys(POSTEN_ARTEN) as [PostenArt, ...PostenArt[]];

/** Reisekosten entstehen nur mit der gebuchten Reise */
export type FreieArt = Exclude<PostenArt, "reisekosten">;

export const FREIE_ARTEN = POSTEN_ART_KEYS.filter((art) => art !== "reisekosten") as [FreieArt, ...FreieArt[]];

/** Was sich anlegen lässt: Der Einzelunternehmer leiht sich selbst nichts, eine Anzahlung ist in der EÜR gleich Ausgabe (§ 11 Abs. 2 EStG) */
export const postenArtenFuer = (rechtsform: Rechtsform, bilanz: boolean): FreieArt[] =>
  FREIE_ARTEN.filter((art) => ({ kapital: isGmbhOderUg(rechtsform), bilanz, alle: true })[POSTEN_ARTEN[art].nur ?? "alle"]);

export const mitZinsen = (art: PostenArt): boolean => POSTEN_ARTEN[art].zinsen;

/** Der stille Gesellschafter bekommt einen Anteil am Gewinn (§ 231 HGB), keinen festen Satz */
export const mitZinssatz = (art: PostenArt): boolean => mitZinsen(art) && art !== "stilleBeteiligung";

/** Wie das Entgelt für das überlassene Geld heißt */
export const entgeltName = (art: PostenArt): "Zinsen" | "Gewinnanteil" => (art === "stilleBeteiligung" ? "Gewinnanteil" : "Zinsen");

export const POSTEN_TEILE = ["kapital", "zins"] as const;

export type PostenTeil = (typeof POSTEN_TEILE)[number];

export interface PostenKontierung {
  art: PostenArt;
  laufzeit: DarlehenLaufzeit;
}

const GESELLSCHAFTERDARLEHEN = {
  // Das Konto ohne Restlaufzeit ist das Verrechnungskonto; ein Darlehen mit eigenem Vertrag steht daneben
  ohne: "gesellschafterdarlehenBis5",
  bis1: "gesellschafterdarlehenBis1",
  bis5: "gesellschafterdarlehenBis5",
  ueber5: "gesellschafterdarlehenUeber5",
} as const;

/** Konto, auf dem der Posten steht */
export function postenKonto({ art, laufzeit }: PostenKontierung, kontenrahmen: Kontenrahmen): string {
  switch (art) {
    case "reisekosten":
      return openbuchKonto("reiseVerbindlichkeit", kontenrahmen);
    case "kautionErhalten":
      return ACCOUNTS[kontenrahmen].erhalteneKautionen;
    case "kautionGezahlt":
      return openbuchKonto("kautionGezahlt", kontenrahmen);
    case "durchlaufend":
      return openbuchKonto("fremdgeld", kontenrahmen);
    case "darlehenGegeben":
      return openbuchKonto("darlehenGegeben", kontenrahmen);
    case "gesellschafterdarlehen":
      return openbuchKonto(GESELLSCHAFTERDARLEHEN[laufzeit], kontenrahmen);
    case "gesellschafterforderung":
      return openbuchKonto("forderungGesellschafter", kontenrahmen);
    case "stilleBeteiligung":
      return openbuchKonto("stilleEinlage", kontenrahmen);
    case "anzahlung":
      return EXPENSE_CATEGORIES.geleisteteAnzahlung[kontenrahmen];
    case "rueckforderung":
      return openbuchKonto("rueckforderung", kontenrahmen);
  }
}

/** Zinskonto: Aufwand beim Darlehen vom Gesellschafter und beim Gewinnanteil des stillen, sonst Ertrag */
export function postenZinskonto({ art }: Pick<PostenKontierung, "art">, kontenrahmen: Kontenrahmen): string {
  if (art === "gesellschafterdarlehen") return openbuchKonto("zinsenGesellschafterdarlehen", kontenrahmen);
  return art === "stilleBeteiligung" ? openbuchKonto("gewinnanteilStille", kontenrahmen) : ACCOUNTS[kontenrahmen].zinsertraege;
}

/** Bankumsatz auf den Posten, Betrag wie auf dem Konto (Ausgang negativ) */
export function postenBankPosting(posten: PostenKontierung, amount: Cents, kontenrahmen: Kontenrahmen, teil: PostenTeil = "kapital"): PostingLine[] {
  const gegen = teil === "zins" ? postenZinskonto(posten, kontenrahmen) : postenKonto(posten, kontenrahmen);
  return [side(ACCOUNTS[kontenrahmen].bank, amount, true, null), side(gegen, amount, false, null)];
}

/** Wie `postenBankPosting`, bar aus der Kasse oder in sie */
export function postenKassePosting(posten: PostenKontierung, amount: Cents, kontenrahmen: Kontenrahmen, teil: PostenTeil = "kapital"): PostingLine[] {
  const { bank, kasse } = ACCOUNTS[kontenrahmen];
  return postenBankPosting(posten, amount, kontenrahmen, teil).map((line) => (line.account === bank ? { ...line, account: kasse } : line));
}

/** Beleg, den ein Posten oder Darlehen bezahlt hat, etwa auf der Reise ausgelegt: Verbindlichkeiten an dessen Konto */
export function belegUeberKontoPosting(konto: string, betrag: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  return [side(ACCOUNTS[kontenrahmen].verbindlichkeiten, betrag, true, null), side(konto, betrag, false, null)];
}

/** Arten, über die sich ein Beleg begleichen lässt: Der Gesellschafter zahlt den Lieferanten direkt, oder die Anzahlung wird verrechnet */
export const zahltBelege = (art: PostenArt): boolean => art === "gesellschafterdarlehen" || art === "anzahlung";

/* Eigene Buchungen ohne Geldbewegung */

export const POSTEN_VORGAENGE = {
  einbehalt: "Einbehalten",
  zinsen: "Zinsen zuschreiben",
} as const;

export type PostenVorgang = keyof typeof POSTEN_VORGAENGE;

export const POSTEN_VORGANG_KEYS = Object.keys(POSTEN_VORGAENGE) as [PostenVorgang, ...PostenVorgang[]];

/** Aufwand, als der ein einbehaltener Teil einer gezahlten Kaution zählen kann */
export const EINBEHALT_KATEGORIEN: ExpenseCategory[] = kategorienMit("direkt").filter((k) => hatEigenschaft(k, "aufwand"));

/** Zinsen schreibt nur zu, wer bilanziert; in der EÜR zählen sie mit der Zahlung (§ 11 EStG) */
export const vorgaengeFuer = (art: PostenArt, bilanz: boolean): PostenVorgang[] => [
  ...(art === "kautionErhalten" || art === "kautionGezahlt" ? (["einbehalt"] as const) : []),
  ...(bilanz && mitZinsen(art) ? (["zinsen"] as const) : []),
];

export interface PostenVorgangAngabe {
  vorgang: PostenVorgang;
  /** Immer positiv */
  betrag: Cents;
  /** Aufwand beim Einbehalt von einer gezahlten Kaution */
  kategorie?: ExpenseCategory | undefined;
}

/** Wie ein Vorgang den Bestand ändert, Vorzeichen wie bei einem Bankumsatz */
export function vorgangBetrag({ art }: Pick<PostenKontierung, "art">, { vorgang, betrag }: PostenVorgangAngabe): Cents {
  const schuld = POSTEN_ARTEN[art].seite === "verbindlichkeit";
  return (vorgang === "zinsen") === schuld ? betrag : -betrag;
}

/**
 * Buchungssatz eines Vorgangs. Von einer erhaltenen Kaution einbehaltener Schadenersatz ist kein Entgelt (Abschn. 1.3 UStAE) und steht auf
 * „Versicherungsentschädigungen und Schadenersatzleistungen“; was der Vermieter von der eigenen Kaution einbehält, ist Aufwand.
 */
export function vorgangPosting(posten: PostenKontierung, angabe: PostenVorgangAngabe, kontenrahmen: Kontenrahmen): PostingLine[] {
  const wirkung = vorgangBetrag(posten, angabe);
  const gegen =
    angabe.vorgang === "zinsen"
      ? postenZinskonto(posten, kontenrahmen)
      : posten.art === "kautionErhalten"
        ? ACCOUNTS[kontenrahmen].schadenersatz
        : EXPENSE_CATEGORIES[angabe.kategorie ?? "sonstiges"][kontenrahmen];
  return [side(postenKonto(posten, kontenrahmen), wirkung, false, null), side(gegen, wirkung, true, null)];
}

/** Was noch zurückzuzahlen ist, immer positiv; 0, wenn schon mehr geflossen ist als geschuldet */
export const postenOffen = (art: PostenArt, bestand: Cents): Cents => {
  const { seite } = POSTEN_ARTEN[art];
  return seite === "beide" ? Math.abs(bestand) : Math.max(0, seite === "verbindlichkeit" ? bestand : -bestand);
};

/** Warum ein Eingang (+) oder Ausgang (−) nicht zum Bestand passt; null = geht. `ausgezahlt`: was für eine Reise schon geflossen ist */
export function postenBewegungFehler(art: PostenArt, teil: PostenTeil, amount: Cents, bestand: Cents, ausgezahlt: Cents = 0): string | null {
  if (amount === 0) return "Der Betrag fehlt.";
  const { seite, zinsen } = POSTEN_ARTEN[art];
  if (teil === "zins") {
    if (!zinsen) return "Zinsen gibt es nur bei Darlehen.";
    return amount > 0 === (seite === "forderung")
      ? null
      : seite === "forderung"
        ? "Zinsen kommen hier als Eingang."
        : `${entgeltName(art)} ${art === "stilleBeteiligung" ? "geht" : "gehen"} hier als Ausgang ab.`;
  }
  if (seite === "beide") return null;
  const erhoeht = amount > 0 === (seite === "verbindlichkeit");
  if (erhoeht) {
    // Reisekosten entstehen nur mit der gebuchten Reise; ein Eingang ist die Überweisung, die von der Bank zurückkommt
    if (art !== "reisekosten" || amount <= ausgezahlt) return null;
    return ausgezahlt > 0 ? `Ausgezahlt sind nur ${formatEuro(ausgezahlt)}.` : "Für die Reise ist noch nichts ausgezahlt, was zurückkommen könnte.";
  }
  const offen = postenOffen(art, bestand);
  if (Math.abs(amount) <= offen) return null;
  return offen === 0 ? "Es ist nichts mehr offen." : `Offen sind ${formatEuro(offen)}.`;
}

const ZINSTAGE = 365;

/**
 * Zinsen vom ersten bis zum letzten Tag, taggenau mit 365 Tagen im Jahr, auf den Bestand am Beginn jedes Tages: Der Tag der Auszahlung
 * zählt nicht, der Tag der Rückzahlung zählt. Immer positiv
 */
export function postenZinsen(bewegungen: readonly { datum: string; betrag: Cents }[], zinssatz: number, von: string, bis: string): Cents {
  const tage = kalendertage(von, bis);
  const summe = tage.reduce((s, tag) => s + Math.abs(bewegungen.reduce((b, x) => (x.datum < tag ? b + x.betrag : b), 0)), 0);
  return roundHalfAwayFromZero((summe * zinssatz) / 10_000 / ZINSTAGE);
}
