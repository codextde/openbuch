import { formatCurrency, formatRate, type TaxBreakdown } from "@haben/core";
import type { Db, Tx } from "../../../db/index.ts";
import { positionenDerRechnung } from "../../../db/openbuch/positionen.ts";
import type { Invoice, InvoiceLine } from "../invoices.ts";
import { belegstand, korrekturstand, offeneMenge, schonZurueck, type Standzeile, standzeilen, summe } from "./korrektur-stand.ts";

/*
 * Grenzen einer Korrektur über das Netto der ganzen Rechnung hinaus (correction-checks.ts): Steht noch ein anderer Satz auf
 * der Rechnung, bliebe das Netto über 0, obwohl die Umsatzsteuer eines Satzes darunter fällt oder dieselbe Position zum
 * zweiten Mal zurückgenommen wird. Beides minderte die Steuer für Entgelt, das es nie gab (§ 17 Abs. 1 UStG).
 */

/** Ein Satz, den diese Korrektur unter 0 mindert; gerechnet in der Währung der Rechnung, damit Kurse nicht um Cent verschieben */
export function satzProblem(bisher: readonly TaxBreakdown[], eigene: readonly TaxBreakdown[], wort: string): string | null {
  const zuViel = eigene.find((zeile) => {
    if (zeile.base >= 0 && zeile.tax >= 0) return false;
    const gleiche = [...bisher, ...eigene].filter(({ rate }) => rate === zeile.rate);
    const summe = (feld: "base" | "tax") => gleiche.reduce((n, t) => n + t[feld], 0);
    return summe("base") < 0 || summe("tax") < 0;
  });
  return zuViel ? `Die Korrekturen mindern die ${wort} zum Steuersatz ${formatRate(zuViel.rate)} unter 0` : null;
}

/**
 * Eine Position, die mit den früheren Korrekturen zusammen mehr als ganz zurückgenommen wäre, in der Menge oder im Betrag nach allen
 * Rabatten. Erkannt wird sie an Bezeichnung, Artikelnummer, Einheit und Satz; eine umbenannte Zeile begrenzt nur satzProblem.
 */
export async function positionProblem(q: Db | Tx, invoice: Invoice, original: Invoice, zeilen?: readonly InvoiceLine[]): Promise<string | null> {
  const { berechnet, korrigiert } = await korrekturstand(q, original, invoice.id);
  const eigene = standzeilen(belegstand(invoice, zeilen ?? (await positionenDerRechnung(q, invoice.id))), original.priceMode);
  for (const zeile of eigene) {
    const [diese, frueher, neue] = [berechnet, korrigiert, eigene].map((stand) => stand.filter(({ position }) => position === zeile.position)) as [
      Standzeile[],
      Standzeile[],
      Standzeile[],
    ];
    const betrag = summe(diese, "betrag");
    if (zeile.betrag * Math.sign(betrag) >= 0) continue;
    const offen = offeneMenge(diese, frueher);
    if (offeneMenge(diese, [...frueher, ...neue]) < 0) return schonZurueck(zeile, offen);
    const rest = (betrag + summe(frueher, "betrag")) * Math.sign(betrag);
    // Je Zeile kann der Betrag um einen Cent gerundet sein
    const toleranz = diese.length + frueher.length + neue.length;
    if (rest + summe(neue, "betrag") * Math.sign(betrag) >= -toleranz) continue;
    if (rest <= toleranz) return schonZurueck(zeile, 0);
    return `An der Position „${zeile.description}“ sind nach Rabatt nur noch ${formatCurrency(rest, original.currency)} ${original.priceMode} übrig`;
  }
  return null;
}
