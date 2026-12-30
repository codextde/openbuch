import { expect, it } from "vitest";
import { inRuhezeit, wegeVon } from "./arten.ts";

it("kennt die Ruhezeit auch über Mitternacht", () => {
  const nacht = Array.from({ length: 24 }, (_, stunde) => stunde).filter((stunde) => inRuhezeit(stunde, 20, 7));
  expect(nacht).toEqual([0, 1, 2, 3, 4, 5, 6, 20, 21, 22, 23]);
  expect(inRuhezeit(12, 12, 14)).toBe(true);
  expect(inRuhezeit(14, 12, 14)).toBe(false);
  expect(inRuhezeit(3, null, null)).toBe(false);
});

it("nimmt die Wahl der Person, sonst die Vorgabe", () => {
  const still = { app: false, mail: false, push: false };
  expect(wegeVon({ aufgabe: still }, "aufgabe")).toEqual(still);
  expect(wegeVon({}, "aufgabe")).toEqual({ app: true, mail: true, push: true });
});
