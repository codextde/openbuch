import { GELEISTETE_ANZAHLUNG } from "../kontenplan.ts";
import { type Cents, formatEuro } from "../money.ts";

/*
 * Geleistete Anzahlungen mit Rechnung (docs/anzahlungen-geleistet.md), nur wenn der Betrieb bilanziert: Der Beleg über die Anzahlung steht auf 1510/1180,
 * bis die Schlussrechnung kommt. Diese weist die ganze Leistung aus und zieht die Anzahlungen mit ihrer Steuer ab (§ 14 Abs. 5 Satz 2 UStG);
 * im Beleg steht der Abzug als Position mit Minus auf demselben Konto. Die Vorsteuer aus der Anzahlung zählt mit Rechnung und Zahlung (§ 15
 * Abs. 1 Satz 1 Nr. 1 Satz 3 UStG), die der Schlussrechnung nur noch vom Rest.
 */

export interface Anzahlungszeile {
  documentId: string;
  datum: string;
  text: string;
  /** Basispunkte */
  taxRate: number;
  /** Positiv: Anzahlung, negativ: Abzug in einer Schlussrechnung */
  net: Cents;
}

/** Was von den Anzahlungen eines Lieferanten noch offen ist: Abzüge zehren je Steuersatz die älteste zuerst auf */
export function offeneAnzahlungen(zeilen: readonly Anzahlungszeile[]): Anzahlungszeile[] {
  const saetze = [...new Set(zeilen.map((z) => z.taxRate))];
  return saetze
    .flatMap((satz) => {
      const imSatz = zeilen.filter((z) => z.taxRate === satz).toSorted((a, b) => a.datum.localeCompare(b.datum));
      const abgezogen = imSatz.reduce((s, z) => s - Math.min(0, z.net), 0);
      const { offen } = imSatz
        .filter((z) => z.net > 0)
        .reduce<{ offen: Anzahlungszeile[]; rest: Cents }>(
          ({ offen, rest }, z) => {
            const weg = Math.min(rest, z.net);
            return { offen: weg < z.net ? [...offen, { ...z, net: z.net - weg }] : offen, rest: rest - weg };
          },
          { offen: [], rest: abgezogen },
        );
      return offen;
    })
    .toSorted((a, b) => a.datum.localeCompare(b.datum));
}

export interface AnzahlungPruefung {
  positionen: readonly { category: string | null; taxRate: number; net: Cents }[];
  bilanz: boolean;
  /** Weist der Beleg Umsatzsteuer aus, die abgezogen wird? */
  mitVorsteuer: boolean;
  /** Liegt die Leistung nach dem Belegdatum? */
  leistungSteht: boolean;
  offen: readonly Pick<Anzahlungszeile, "taxRate" | "net">[];
}

/** Was vor dem Buchen an einer geleisteten Anzahlung oder ihrem Abzug fehlt; ohne Punkt am Ende wie die übrigen Hinweise */
export function anzahlungFehlt({ positionen, bilanz, mitVorsteuer, leistungSteht, offen }: AnzahlungPruefung): string[] {
  const anzahlungen = positionen.filter((p) => p.category === GELEISTETE_ANZAHLUNG);
  if (anzahlungen.length === 0) return [];
  if (!bilanz) return ["Eine geleistete Anzahlung gibt es nur, wenn du bilanzierst. In der EÜR zählt die Zahlung sofort: Wähle die Kategorie der Leistung"];
  const fehlt: string[] = [];
  if (mitVorsteuer && !leistungSteht && anzahlungen.some((p) => p.net > 0))
    fehlt.push("Trag bei der Anzahlung unter „Leistung“ ein, wann geleistet wird. Bis dahin zählt die Vorsteuer erst mit der Zahlung");
  for (const satz of new Set(anzahlungen.filter((p) => p.net < 0).map((p) => p.taxRate))) {
    const abzug = anzahlungen.filter((p) => p.net < 0 && p.taxRate === satz).reduce((s, p) => s - p.net, 0);
    const summe = offen.filter((o) => o.taxRate === satz).reduce((s, o) => s + o.net, 0);
    if (abzug > summe)
      fehlt.push(`Bei diesem Lieferanten sind zu ${satz / 100} % nur ${formatEuro(summe)} netto Anzahlung offen, abgezogen sind ${formatEuro(abzug)}`);
  }
  return fehlt;
}
