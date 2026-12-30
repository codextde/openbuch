import type { Cents } from "./money.ts";
import { periodRange, type VatPeriod } from "./period.ts";
import type { VatPayment, VatPosten } from "./ustva-posten.ts";

const ueberschneiden = (a: VatPeriod, b: VatPeriod) => periodRange(a).start < periodRange(b).end && periodRange(b).start < periodRange(a).end;

/**
 * Voranmeldungen für den falschen Zeitraum (Quartal statt Monat oder umgekehrt) sind durch die richtigen ersetzt. Zahlungen
 * auf eine ersetzte gelten für die, die sie ersetzen: der Reihe nach bis zu deren Betrag, was übrig bleibt, ohne Bezug.
 * `ersetzt`: Zeitraum je ersetzter Anmeldung.
 */
export function zahlungenUmhaengen(posten: readonly VatPosten[], payments: readonly VatPayment[], ersetzt: ReadonlyMap<string, VatPeriod>): VatPayment[] {
  const offen = new Map(posten.map((p) => [p.vatReturnId, p.betrag]));
  for (const z of payments) if (z.vatReturnId && offen.has(z.vatReturnId)) offen.set(z.vatReturnId, offen.get(z.vatReturnId)! + z.amount);
  return payments.flatMap((z) => {
    const frueher = z.vatReturnId ? ersetzt.get(z.vatReturnId) : undefined;
    if (!frueher) return [z];
    // Eine Lastschrift (negativ) bezahlt eine Zahllast (positiv), eine Erstattung einen Überschuss
    const ziele = posten.filter((p) => ueberschneiden(p, frueher) && Math.sign(offen.get(p.vatReturnId)!) === -Math.sign(z.amount));
    const { rest, teile } = ziele.reduce<{ rest: Cents; teile: VatPayment[] }>(
      (stand, p) => {
        const schuld = offen.get(p.vatReturnId)!;
        const teil = Math.min(Math.abs(stand.rest), Math.abs(schuld)) * Math.sign(stand.rest);
        if (teil === 0) return stand;
        offen.set(p.vatReturnId, schuld + teil);
        return { rest: stand.rest - teil, teile: [...stand.teile, { ...z, vatReturnId: p.vatReturnId, amount: teil }] };
      },
      { rest: z.amount, teile: [] },
    );
    return rest === 0 ? teile : [...teile, { ...z, vatReturnId: null, amount: rest }];
  });
}
