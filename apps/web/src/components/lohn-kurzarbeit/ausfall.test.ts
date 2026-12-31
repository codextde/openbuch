import { describe, expect, it } from "vitest";
import { ausfallLesen, feiertagHinweis } from "./ausfall.ts";

describe("Ausfall in Stunden oder Prozent", () => {
  it("rechnet Prozent auf die Stunden um, die ausfallen können", () => {
    // 176 Stunden im Monat, 16 davon Feiertag und Urlaub: 40 % von 160 Stunden
    expect(ausfallLesen("40", "prozent", 160_00)).toBe(64_00);
    expect(ausfallLesen("33,33", "prozent", 160_00)).toBe(53_33);
    expect(ausfallLesen("100", "prozent", 160_00)).toBe(160_00);
    expect(ausfallLesen("38,5", "stunden", 160_00)).toBe(38_50);
  });

  it("nimmt weder mehr als 100 % noch Text", () => {
    expect([ausfallLesen("101", "prozent", 160_00), ausfallLesen("halb", "prozent", 160_00), ausfallLesen("", "stunden", 160_00)]).toEqual([null, null, null]);
  });
});

describe("Feiertag mit Lohn in Höhe des Kurzarbeitergeldes (§ 2 Abs. 2 EFZG)", () => {
  it("sagt am Feld, dass nur der Ausfall zählt: bei halber Kurzarbeit 4 von 8 Stunden", () => {
    expect(feiertagHinweis(8_00)).toBe(
      "Nur die Stunden, die an dem Feiertag auch ohne ihn ausgefallen wären, bei halber Kurzarbeit 4 von 8. In diesem Monat höchstens 8 Stunden. Leer zahlst du den vollen Lohn.",
    );
  });
});
