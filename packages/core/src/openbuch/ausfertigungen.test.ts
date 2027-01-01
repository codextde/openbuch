import { expect, it } from "vitest";
import { ausfertigungen } from "./ausfertigungen.ts";
import type { BelegZurZahlung } from "./zahlung-zum-beleg.ts";

const beleg = (id: string, teil: Partial<BelegZurZahlung>): BelegZurZahlung => ({
  ...{ id, nummern: [], name: "Funknetz Mobil GmbH", ibans: [], datum: "2026-03-01", ab: "2026-03-01", betraege: [4_590], ueberweisungen: [] },
  ...teil,
});
const gruppen = (belege: BelegZurZahlung[], verschiedene: string[] = []) => ausfertigungen(belege, new Set(verschiedene)).map((g) => g.map((b) => b.id));

it("findet dieselbe Rechnung bei anders geschriebener, gekürzter oder fehlender Nummer", () => {
  const belege = [
    beleg("a", { nummern: ["RE-2026-0077"] }),
    beleg("b", { nummern: ["RE-2026-0078"], datum: "2026-03-02" }),
    beleg("c", { nummern: ["Rechnung 77"], datum: "2026-03-05" }),
    beleg("d", { nummern: ["20260078"], datum: null }),
    // Ohne Nummer zählt der Tag, auch neben einem Beleg mit Nummer
    beleg("e", { datum: "2026-03-02" }),
    beleg("f", { datum: "2026-03-09" }),
    beleg("g", { nummern: ["0077"], betraege: [5_000] }),
    beleg("h", { nummern: ["R-9"], datum: "2026-03-09" }),
  ];
  expect(gruppen(belege)).toEqual([["a", "c"], ["b", "d", "e"], ["f", "h"], ["g"]]);
  expect(gruppen(belege, ["a|c"])).toEqual([["a"], ["b", "d", "e"], ["c"], ["f", "h"], ["g"]]);
});

it("vergleicht 4.000 Rechnungen über denselben Betrag nicht jede mit jeder", () => {
  // let: wie oft ein Vergleich die IBANs eines Belegs liest
  let gelesen = 0;
  const belege = Array.from({ length: 4_000 }, (_, i) => {
    const b = beleg(`b${i}`, { nummern: [`MF-${10_000 + i}`] });
    return Object.defineProperty(b, "ibans", {
      get: () => {
        gelesen++;
        return [];
      },
    });
  });
  expect(ausfertigungen(belege, new Set())).toHaveLength(4_000);
  // Jede mit jeder wären 8 Millionen Paare
  expect(gelesen).toBeLessThan(2_000_000);
});
