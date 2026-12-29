import {
  ACCOUNT_NAMES,
  ACCOUNTS,
  type Kontenrahmen,
  formatEuro,
  type KategorieAngabe,
  kategorieFehler,
  kategorieVorschlag,
  kontoImBuchungsjahr,
  wirtschaftsjahrZu,
} from "@haben/core";
import type { Notice } from "../../lib/use-action.ts";

/* Rechnen und Texte der Sammelaktionen in der Bankliste (-bank-auswahl-leiste.tsx) */

export type SammelUmsatz = { amount: number; open: number; bookingDate: string };

/** Summe der offenen Beträge */
export const sammelSumme = (umsaetze: readonly { open: number }[]) => umsaetze.reduce((summe, u) => summe + u.open, 0);

/** Nur Eingänge oder nur Ausgänge; eine Kategorie gilt für eines von beiden */
export function sammelRichtung(umsaetze: readonly { open: number }[]): "eingang" | "ausgang" | "gemischt" {
  if (umsaetze.every((u) => u.open > 0)) return "eingang";
  return umsaetze.every((u) => u.open < 0) ? "ausgang" : "gemischt";
}

export interface VorschauZeile {
  konto: string;
  kontoName: string;
  steuer: string;
  betrag: number;
}

/** Eine Kategorie oder eine Buchungsart mit festem Konto */
export type SammelBuchung = KategorieAngabe | "gebuehren" | "zinsertrag";

/** Zeilen eines Umsatzes ohne die Bank, mit dem Vorzeichen des Umsatzes */
function buchungszeilen(buchung: SammelBuchung, betrag: number, kontenrahmen: Kontenrahmen, jahr: number): VorschauZeile[] {
  if (typeof buchung !== "string") return kategorieVorschlag(buchung, betrag, kontenrahmen, jahr);
  const { nebenkostenGeldverkehr, zinsertraege } = ACCOUNTS[kontenrahmen];
  const konto = kontoImBuchungsjahr(kontenrahmen, buchung === "gebuehren" ? nebenkostenGeldverkehr : zinsertraege, jahr, "allocation");
  return [{ konto, kontoName: ACCOUNT_NAMES[kontenrahmen][konto] ?? "", steuer: "ohne", betrag }];
}

/** Was die Kategorie je Konto bucht, je Umsatz gerechnet wie beim Buchen: So stimmt die Steuer auf den Cent. Null bei ungültiger Angabe */
export function sammelVorschau(
  umsaetze: readonly SammelUmsatz[],
  buchung: SammelBuchung,
  kontenrahmen: Kontenrahmen,
  beginnMonat: number,
): VorschauZeile[] | null {
  if (typeof buchung !== "string" && kategorieFehler(buchung, buchung.kategorie === "erloese" && buchung.steuersatz === 0)) return null;
  const summen = new Map<string, VorschauZeile>();
  for (const umsatz of umsaetze) {
    const { jahr } = wirtschaftsjahrZu(umsatz.bookingDate, { beginnMonat });
    for (const zeile of buchungszeilen(buchung, umsatz.open, kontenrahmen, jahr)) {
      const key = `${zeile.konto}|${zeile.steuer}`;
      const bisher = summen.get(key);
      summen.set(key, { ...zeile, betrag: (bisher?.betrag ?? 0) + zeile.betrag });
    }
  }
  return [...summen.values()].sort((a, b) => a.konto.localeCompare(b.konto));
}

export type Sammelergebnis = { erledigt: number; fehler: readonly { umsatz: string; grund: string }[] };

export const umsaetzeText = (n: number) => (n === 1 ? "1 Umsatz" : `${n} Umsätze`);

/** Meldung nach einer Sammelaktion: was ging und je Umsatz, was nicht ging. `getan` etwa „gebucht“ */
export function sammelMeldung({ erledigt, fehler }: Sammelergebnis, getan: string): NonNullable<Notice> {
  if (fehler.length === 0) return { tone: "ok", text: `${umsaetzeText(erledigt)} ${getan}.`, fokus: true };
  const kopf = erledigt === 0 ? `Kein Umsatz ${getan}.` : `${umsaetzeText(erledigt)} ${getan}, ${fehler.length} nicht.`;
  return { tone: erledigt === 0 ? "danger" : "info", text: [kopf, ...fehler.map((f) => `${f.umsatz}: ${f.grund}`)].join("\n"), fokus: true };
}

/** Betrag mit echtem Minuszeichen, wie in der Umsatzliste */
export const mitMinus = (cent: number) => `${cent < 0 ? "−" : ""}${formatEuro(Math.abs(cent))}`;
