import type { BareinnahmeAngabe } from "./bareinnahme.ts";
import { ACCOUNTS, EXPENSE_CATEGORIES, type Kontenrahmen } from "./kontenplan.ts";
import { LOHN_KONTEN } from "./lohn-buchung.ts";
import type { Cents } from "./money.ts";
import { side, type PostingLine } from "./posting.ts";

/*
 * Kassenbuch für Läden und Gastronomie: Anfangsbestand, Tageseinnahme laut Z-Bon mit Kartenzahlungen und Trinkgeld,
 * Hinweis zur Obergrenze für Barzahlungen.
 */

/** Weitere Arten von Zeilen im Kassenbuch, neben denen von Haben (CASH_BOOKINGS, Beleg, Rechnung, Einnahme) */
export const KASSEN_ARTEN = {
  eroeffnung: "Anfangsbestand",
  karte: "Kartenzahlungen",
  trinkgeld: "Trinkgeld für Angestellte",
  lohn: "Lohn bar ausgezahlt",
} as const;

export type KassenArt = keyof typeof KASSEN_ARTEN;

export const istKassenArt = (kind: string): kind is KassenArt => Object.hasOwn(KASSEN_ARTEN, kind);

/**
 * Buchung einer weiteren Art, Eingänge positiv.
 * - Anfangsbestand: gegen 9000 Saldenvorträge. Das Geld gehörte schon zum Betrieb; eine Einlage wäre es nicht, sie zählte
 *   sonst bei den Überentnahmen mit (§ 4 Abs. 4a EStG).
 * - Kartenzahlungen: gegen Geldtransit, bis der Anbieter auszahlt.
 * - Trinkgeld für Angestellte: gegen das Konto für durchlaufende Posten. Es gehört ihnen und ist weder Einnahme noch
 *   Entgelt (§ 3 Nr. 51 EStG, Abschnitt 10.1 Abs. 5 Satz 3 UStAE); Trinkgeld an den Unternehmer ist dagegen Umsatz.
 * - Lohn: gegen die Verbindlichkeit aus der gebuchten Abrechnung, wie bei der Überweisung im Bankabgleich.
 */
export function kassenArtPosting(kind: KassenArt, amount: Cents, kontenrahmen: Kontenrahmen): PostingLine[] {
  const { kasse, saldenvortrag, geldtransit, verrechnung } = ACCOUNTS[kontenrahmen];
  const gegen = { eroeffnung: saldenvortrag, karte: geldtransit, trinkgeld: verrechnung, lohn: LOHN_KONTEN[kontenrahmen].verbLohn }[kind];
  return [side(kasse, amount, true, null), side(gegen, amount, false, null)];
}

export interface Tageseinnahme {
  datum: string;
  /** Laufende Nummer des Z-Bons */
  zNummer: number | null;
  /** Name der Kasse, wenn es mehrere gibt */
  kasse: string;
  /** Umsatz des Tages je Steuer, bar und Karte zusammen, ohne Trinkgeld für Angestellte */
  umsaetze: readonly { steuer: BareinnahmeAngabe; betrag: Cents }[];
  /** Was die Karten-Terminals melden, je Anbieter, samt Trinkgeld */
  karten: readonly { anbieter: string; betrag: Cents }[];
  /** Im Betrag der Karten enthaltenes Trinkgeld für Angestellte */
  trinkgeld: Cents;
  /** Das Trinkgeld haben die Angestellten gleich bar aus der Kasse bekommen */
  trinkgeldAusgezahlt: boolean;
  privatentnahme: Cents;
  zurBank: Cents;
}

export type Tageszeile =
  | { kind: "einnahme"; amount: Cents; text: string; steuer: BareinnahmeAngabe }
  | { kind: "karte"; amount: Cents; text: string; anbieter: string }
  | { kind: "trinkgeld" | "entnahme" | "einzahlung"; amount: Cents; text: string };

const summe = (werte: readonly { betrag: Cents }[]) => werte.reduce((s, w) => s + w.betrag, 0);

/** Warum sich die Tageseinnahme so nicht buchen lässt; null = geht. Ein Z-Bon ohne Umsatz geht mit seiner Nummer, sonst fehlte sie */
export function tageseinnahmeFehler(t: Tageseinnahme): string | null {
  const umsatz = summe(t.umsaetze);
  if (umsatz === 0 && t.zNummer === null) return "Trage den Umsatz des Tages ein. Ein Z-Bon ohne Umsatz braucht seine Z-Nummer.";
  const karten = summe(t.karten);
  if (t.trinkgeld > karten) return "Das Trinkgeld auf Karte ist höher als die Kartenzahlungen.";
  if (karten - t.trinkgeld > umsatz) return "Die Kartenzahlungen sind höher als der Umsatz des Tages. Liegt Trinkgeld darin, trage es ein.";
  return null;
}

/** „Tageseinnahme 28.12.2026 · Z 124 · Theke“, der gemeinsame Text der Zeilen */
export function tageseinnahmeText({ datum, zNummer, kasse }: Pick<Tageseinnahme, "datum" | "zNummer" | "kasse">): string {
  const tag = datum.split("-").reverse().join(".");
  return [`Tageseinnahme ${tag}`, zNummer !== null && `Z ${zNummer}`, kasse].filter(Boolean).join(" · ");
}

/**
 * Zeilen im Kassenbuch in ihrer Reihenfolge: erst der ganze Umsatz je Steuersatz, dann gehen die Kartenzahlungen einzeln
 * gekennzeichnet wieder hinaus. So lässt die Finanzverwaltung den gemeinsamen Eintrag gelten, denn die Kasse bleibt
 * sturzfähig (GoBD, BMF vom 28.11.2019, Rz. 55). Vor `tageseinnahmeFehler` prüfen.
 */
export function tageseinnahmeZeilen(t: Tageseinnahme): Tageszeile[] {
  const text = tageseinnahmeText(t);
  const zeilen: Tageszeile[] = [
    ...t.umsaetze.map(({ steuer, betrag }) => ({ kind: "einnahme" as const, amount: betrag, text, steuer })),
    { kind: "trinkgeld", amount: t.trinkgeld, text: `Trinkgeld über Karte · ${text}` },
    ...t.karten.map(({ anbieter, betrag }) => ({ kind: "karte" as const, amount: -betrag, text: `${anbieter} · ${text}`, anbieter })),
    { kind: "trinkgeld", amount: t.trinkgeldAusgezahlt ? -t.trinkgeld : 0, text: `Trinkgeld ausgezahlt · ${text}` },
    { kind: "entnahme", amount: -t.privatentnahme, text: `Entnahme · ${text}` },
    { kind: "einzahlung", amount: -t.zurBank, text: `Zur Bank gebracht · ${text}` },
  ];
  return zeilen.filter((z) => z.amount !== 0);
}

export const tageseinnahmeBar = (t: Tageseinnahme): Cents => tageseinnahmeZeilen(t).reduce((s, z) => s + z.amount, 0);

/** Nummern, die zwischen der kleinsten und der größten fehlen; höchstens `limit` */
export function fehlendeNummern(nummern: readonly number[], limit = 5): number[] {
  const da = new Set(nummern);
  const sortiert = [...da].sort((a, b) => a - b);
  const luecken = sortiert.flatMap((n, i) => {
    const naechste = sortiert[i + 1];
    return naechste === undefined ? [] : Array.from({ length: Math.min(naechste - n - 1, limit) }, (_, k) => n + 1 + k);
  });
  return luecken.slice(0, limit);
}

export interface OffeneKartenzahlung {
  id: string;
  anbieter: string;
  datum: string;
  /** Ohne Vorzeichen */
  betrag: Cents;
}

/** Höchste Gebühr, mit der sich eine Auszahlung noch von selbst zuordnet: 4 % und 1 € */
const gebuehrMoeglich = (brutto: Cents) => Math.floor(brutto * 0.04) + 100;

const buchstaben = (text: string) => text.toLowerCase().replace(/[^a-z0-9äöüß]/g, "");

/**
 * Kartenzahlungen, die eine Auszahlung abdeckt: Der Umsatz nennt den Anbieter, und aufeinanderfolgende Tage ergeben seinen
 * Betrag, höchstens um eine übliche Gebühr mehr. Passen mehrere Folgen, zählt die mit der kleinsten Abweichung; sonst null.
 */
export function kartenZurAuszahlung(
  umsatz: { amount: Cents; bookingDate: string; counterpartyName: string; purpose: string },
  offene: readonly OffeneKartenzahlung[],
): OffeneKartenzahlung[] | null {
  if (umsatz.amount <= 0) return null;
  const text = buchstaben(`${umsatz.counterpartyName}${umsatz.purpose}`);
  const treffer = [...new Set(offene.map((o) => o.anbieter))]
    .filter((anbieter) => buchstaben(anbieter).length >= 3 && text.includes(buchstaben(anbieter)))
    .flatMap((anbieter) => {
      const tage = offene.filter((o) => o.anbieter === anbieter && o.datum <= umsatz.bookingDate).sort((a, b) => a.datum.localeCompare(b.datum));
      return tage.flatMap((_, von) =>
        tage.slice(von).flatMap((_tag, bis) => {
          const folge = tage.slice(von, von + bis + 1);
          const brutto = summe(folge);
          const gebuehr = brutto - umsatz.amount;
          return gebuehr >= 0 && gebuehr <= gebuehrMoeglich(brutto) ? [{ folge, gebuehr }] : [];
        }),
      );
    })
    .sort((a, b) => a.gebuehr - b.gebuehr);
  return treffer[0]?.folge ?? null;
}

/** Ab diesem Tag gilt die Obergrenze (Art. 90 der Verordnung (EU) 2024/1624) */
const BARGELD_GRENZE_AB = "2027-07-10";
const BARGELD_GRENZE: Cents = 10_000_00;

/**
 * Hinweis zur Obergrenze von 10.000 € für Barzahlungen im Geschäft (Art. 80 Abs. 1 der Verordnung (EU) 2024/1624). Auch
 * Teilzahlungen, die zusammengehören, zählen zusammen; das weiß OpenBuch nicht und sperrt deshalb nichts. Eine Ausgabe
 * (`ausgabe`) entgegen dem Verbot ist nicht abziehbar (§ 4 Abs. 5 Satz 1 Nr. 14, § 52 Abs. 6 EStG, BGBl. 2026 I Nr. 408).
 */
export function bargeldGrenzeHinweis(amount: Cents, datum: string, ausgabe = false): string | null {
  if (Math.abs(amount) <= BARGELD_GRENZE) return null;
  const verbot = "Über 10.000 € darfst du im Geschäft nicht mehr bar annehmen oder zahlen, auch nicht in Teilen (Art. 80 der Verordnung (EU) 2024/1624).";
  return datum >= BARGELD_GRENZE_AB
    ? ausgabe
      ? `${verbot} Die Ausgabe mindert den Gewinn nicht (§ 4 Abs. 5 Satz 1 Nr. 14 EStG). Sie gehört auf einen Beleg mit der Kategorie „${EXPENSE_CATEGORIES.barzahlungNichtAbziehbar.label}“.`
      : verbot
    : "Ab dem 10. Juli 2027 darfst du im Geschäft höchstens 10.000 € bar annehmen oder zahlen (Art. 80 der Verordnung (EU) 2024/1624).";
}
