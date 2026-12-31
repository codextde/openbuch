import {
  computeInvoiceTotals,
  type Discount,
  discountedSelection,
  lineDiscountAmount,
  pricedAmount,
  roundHalfAwayFromZero,
  type TaxBreakdown,
} from "@haben/core";
import type { Tx } from "../../../db/index.ts";
import type { LineInput } from "../draft-schema.ts";
import { InvoiceError } from "../invoice-error.ts";
import { correctionBasis } from "../invoice-taxes.ts";
import type { Invoice } from "../invoices.ts";
import { korrekturstand, offeneMenge, schonZurueck, type Standzeile, standzeilen, summe } from "./korrektur-stand.ts";

/** Position der Rechnung (Stelle in `items`) und die Menge in Tausendsteln, die eine Korrektur davon zurücknimmt */
type Teilmenge = { stelle: number; menge: number };

/**
 * Korrekturzeilen über einen Teil der Menge, etwa zwei von fünf Stück. Preis und Rabatt in Prozent gelten je Einheit; ein fester
 * Rabatt, an der Position oder als ihr Anteil am Gesamtrabatt, mindert im Verhältnis der Mengen und steht dann an der Position.
 */
function teilmengen(items: LineInput[], discount: Discount | null, auswahl: readonly Teilmenge[]): { lines: LineInput[]; discount: Discount | null } {
  const fest = discount?.kind === "betrag" ? discount : null;
  const lines = [...auswahl]
    .sort((a, b) => a.stelle - b.stelle)
    .map(({ stelle, menge }) => {
      const anteil = discountedSelection(items, fest, (i) => i === stelle);
      const [line] = anteil.lines;
      if (!line || menge > Math.abs(line.quantity)) throw new InvoiceError("Nimm höchstens die berechnete Menge einer Position zurück.");
      const quantity = Math.sign(line.quantity) * menge;
      if (!anteil.discount && line.discount?.kind !== "betrag") return { ...line, quantity };
      const rabatt = lineDiscountAmount(pricedAmount(line.quantity, line), line.discount) + (anteil.discount?.value ?? 0);
      const value = roundHalfAwayFromZero((rabatt * menge) / Math.abs(line.quantity));
      return { ...line, quantity, discount: value === 0 ? null : { kind: "betrag" as const, value } };
    });
  return { lines, discount: fest ? null : discount };
}

type Zeilen = { lines: LineInput[]; discount: Discount | null };
type Stand = Awaited<ReturnType<typeof korrekturstand>>;

/** Höchstens so viele Cent kommen aus dem Runden; mehr ist ein gewollter Unterschied und bleibt */
const gerundet = (cent: number, zeilen: number) => Math.abs(cent) <= zeilen;

const je = (position: string) => (zeilen: Standzeile[]) => zeilen.filter((zeile) => zeile.position === position);

/** Lehnt mehr als den Rest der Menge ab. Ist eine Position damit ganz zurückgenommen, sagt `cent`, was vom Runden der Teile noch fehlt */
function rundungsreste({ berechnet, korrigiert }: Stand, neue: Standzeile[]) {
  return [...new Set(neue.map(({ position }) => position))].map((position) => {
    const dazu = je(position);
    const [zeile] = dazu(neue);
    const frueher = dazu(korrigiert);
    // Nachlass oder Abnutzung? Was ein Stück danach noch wert ist, weiß nur, wer die Korrektur geschrieben hat
    if (frueher.some(({ preis }) => dazu(berechnet).every((andere) => andere.preis !== preis)))
      throw new InvoiceError(`Die Position „${zeile!.description}“ ist schon mit einem anderen Preis korrigiert. Leg diese Korrektur in OpenBuch an.`);
    const danach = offeneMenge(dazu(berechnet), [...frueher, ...dazu(neue)]);
    if (danach < 0) throw new InvoiceError(`${schonZurueck(zeile!, offeneMenge(dazu(berechnet), frueher))}.`);
    const rest = summe(dazu([...berechnet, ...korrigiert, ...neue]), "betrag");
    return { taxRate: zeile!.taxRate, cent: danach === 0 && gerundet(rest, frueher.length + dazu(neue).length) ? -rest : 0 };
  });
}

/** Zeile, mit der die Korrektur beim Satz genau `ziel` ergibt; ein Gesamtrabatt in Prozent mindert auch sie */
function rundungszeile(invoice: Invoice, { lines, discount }: Zeilen, taxRate: number, cent: number, summeMit: (zeilen: LineInput[]) => number): LineInput {
  const { kost1Id = null, kost2Id = null, ownAccountId = null } = lines.findLast((line) => line.taxRate === taxRate)!;
  const zeile = (unitPrice: number): LineInput => ({
    ...{ description: invoice.language === "en" ? "Rounding" : "Rundung", quantity: 1000, unit: "Psch.", unitPrice, taxRate: taxRate as LineInput["taxRate"] },
    ...{ kost1Id, kost2Id, ownAccountId },
  });
  const ziel = summeMit(lines) + cent;
  const hoechstens = discount?.kind === "prozent" ? 10_001 : 1;
  const preis = Array.from({ length: hoechstens }, (_, i) => cent + i * Math.sign(cent)).find((wert) => summeMit([...lines, zeile(wert)]) === ziel);
  return zeile(preis ?? cent);
}

/**
 * Korrektur über Teile der Menge, höchstens über das, was frühere Korrekturen übrig lassen. Jeder Teil rundet für sich. Die Korrektur,
 * mit der eine Position oder ein ganzer Steuersatz zurückgenommen ist, nimmt deshalb genau den Rest: Eine Zeile gleicht den Cent aus.
 */
export async function korrekturNachMengen(
  tx: Tx,
  invoice: Invoice,
  items: LineInput[],
  discount: Discount | null,
  auswahl: readonly Teilmenge[],
): Promise<Zeilen> {
  const { priceMode } = invoice;
  const teil = teilmengen(items, discount, auswahl);
  const stand = await korrekturstand(tx, invoice);
  const neue = standzeilen({ ...teil, priceMode }, priceMode);
  const reste = rundungsreste(stand, neue);
  const wert = ({ base, tax }: TaxBreakdown) => (priceMode === "brutto" ? base + tax : base);
  const alle = [...stand.korrigiert, ...neue];
  const ausgleich = (await correctionBasis(tx, invoice.id)).document.flatMap((satz) => {
    if (!teil.lines.some((line) => line.taxRate === satz.rate)) return [];
    const summeMit = (lines: LineInput[]) => wert(computeInvoiceTotals(lines, priceMode, teil.discount).taxes.find(({ rate }) => rate === satz.rate)!);
    const jePosition = reste.filter(({ taxRate }) => taxRate === satz.rate).reduce((cent, rest) => cent + rest.cent, 0);
    const rest = wert(satz) + summeMit(teil.lines);
    const ganz = stand.berechnet.every(
      ({ taxRate, position }) => taxRate !== satz.rate || offeneMenge(je(position)(stand.berechnet), je(position)(alle)) === 0,
    );
    const darunter = Math.sign(rest + jePosition) === -Math.sign(wert(satz));
    const amSatz = (ganz || darunter) && gerundet(rest, alle.filter(({ taxRate }) => taxRate === satz.rate).length);
    const cent = amSatz ? -rest : jePosition;
    return cent === 0 ? [] : [rundungszeile(invoice, teil, satz.rate, cent, summeMit)];
  });
  return { ...teil, lines: [...teil.lines, ...ausgleich] };
}
