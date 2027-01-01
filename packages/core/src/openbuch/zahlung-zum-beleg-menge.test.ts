import { expect, it } from "vitest";
import { addDays } from "../holidays.ts";
import { type BankAbgang, type BelegZurZahlung, zahlungenZuBelegen } from "./zahlung-zum-beleg.ts";

/*
 * Drei Lieferanten mit immer demselben Betrag: So viele Belege passen zu so vielen Abbuchungen, dass jeder Vergleich aller mit
 * allen Minuten dauert und der Server so lange keine Seite mehr ausliefert.
 */
const LIEFERANTEN = ["Funknetz Mobil GmbH", "Bürobedarf Klee", "Stadtwerke Nord"];
const tag = (i: number) => addDays("2024-01-01", i % 1000);

it("ordnet 500 offene Belege und 15.000 Abbuchungen in Sekunden zu", { timeout: 20_000 }, () => {
  const belege = Array.from({ length: 500 }, (_, i): BelegZurZahlung => {
    const ab = tag(i * 2);
    return {
      id: `b${i}`,
      nummern: [`MF-${1000 + i}`],
      name: LIEFERANTEN[i % 3]!,
      ibans: [],
      datum: ab,
      ab,
      bis: addDays(ab, 40),
      betraege: [4590],
      ueberweisungen: [],
    };
  });
  const abgaenge = Array.from(
    { length: 15_000 },
    (_, i): BankAbgang => ({
      ...{ id: `a${i}`, tag: tag(i), betrag: 4590, kontoId: "k", name: LIEFERANTEN[i % 3]!, iban: null, bankReference: "", endToEndId: "" },
      purpose: i < 500 ? `Rechnung MF-${1000 + i}` : `Abschlag Kundennummer ${i}`,
    }),
  );
  const zu = zahlungenZuBelegen(abgaenge, belege);
  expect(zu.get("a10")).toMatchObject({ art: "wahrscheinlich", belege: ["b10"] });
  expect(belege.every((b) => [...zu.values()].some((z) => z.belege.includes(b.id)))).toBe(true);
});
