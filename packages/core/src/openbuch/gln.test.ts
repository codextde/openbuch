import { expect, it } from "vitest";
import { glnProblem, normalizeGln } from "./gln.ts";

it("prüft 13 Ziffern und die Prüfziffer", () => {
  // Beispielnummer aus den GS1 General Specifications (4012345000009)
  expect(glnProblem("4012345000009")).toBeNull();
  expect(glnProblem("40 12345 00000 9")).toBeNull();
  expect(glnProblem("")).toBeNull();
  expect(glnProblem("4012345000008")).toMatch(/Prüfziffer/);
  expect(glnProblem("401234500000")).toMatch(/13 Ziffern/);
  expect(glnProblem("40123450000O9")).toMatch(/13 Ziffern/);
  expect(normalizeGln("4012345-000009")).toBe("4012345000009");
});
