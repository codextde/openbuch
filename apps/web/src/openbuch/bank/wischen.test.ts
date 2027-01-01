import { expect, it } from "vitest";
import { wischziel } from "./wischen.ts";

it("nach rechts zuordnen, nach links ablehnen, erst ab 80 Pixeln", () => {
  expect(wischziel(80, 0)).toBe("zuordnen");
  expect(wischziel(-120, 20)).toBe("ablehnen");
  expect(wischziel(79, 0)).toBe(null);
  expect(wischziel(-40, 0)).toBe(null);
});

it("entscheidet nichts, wenn jemand schräg die Seite rollt", () => {
  expect(wischziel(90, 60)).toBe(null);
  expect(wischziel(-100, -90)).toBe(null);
});
