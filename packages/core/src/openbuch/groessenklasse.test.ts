import { expect, it } from "vitest";
import { groessenklasse, stichtagsklasse } from "./groessenklasse.ts";

const T = 1_000_00;
const m = (bilanzsumme: number, umsatz: number) => ({ bilanzsumme: bilanzsumme * T, umsatz: umsatz * T });

it("stuft nach Bilanzsumme und Umsatz ein; genau an der Grenze bleibt die Klasse", () => {
  expect(stichtagsklasse(m(450, 900))).toEqual({ mindestens: "kleinst", hoechstens: "kleinst" });
  expect(stichtagsklasse(m(451, 901))).toEqual({ mindestens: "klein", hoechstens: "klein" });
  expect(stichtagsklasse(m(7_501, 15_001))).toEqual({ mindestens: "mittel", hoechstens: "mittel" });
  expect(stichtagsklasse(m(25_001, 50_001))).toEqual({ mindestens: "gross", hoechstens: "gross" });
});

it("lässt offen, wo die Zahl der Arbeitnehmer entscheidet", () => {
  expect(stichtagsklasse(m(451, 100))).toEqual({ mindestens: "kleinst", hoechstens: "klein" });
  // Eine hohe Bilanzsumme allein: mit mehr als 50 Arbeitnehmern mittelgroß
  expect(stichtagsklasse(m(8_000, 100))).toEqual({ mindestens: "kleinst", hoechstens: "mittel" });
});

it("entscheidet mit der Zahl der Arbeitnehmer, wenn ein anderes Merkmal über der Grenze liegt (§ 267a Abs. 1 HGB)", () => {
  expect(stichtagsklasse({ ...m(451, 100), arbeitnehmer: 10 })).toEqual({ mindestens: "kleinst", hoechstens: "kleinst" });
  expect(stichtagsklasse({ ...m(451, 100), arbeitnehmer: 11 })).toEqual({ mindestens: "klein", hoechstens: "klein" });
  expect(stichtagsklasse({ ...m(8_000, 100), arbeitnehmer: 60 })).toEqual({ mindestens: "mittel", hoechstens: "mittel" });
  // Viele Arbeitnehmer allein ändern nichts
  expect(stichtagsklasse({ ...m(100, 100), arbeitnehmer: 300 })).toEqual({ mindestens: "kleinst", hoechstens: "kleinst" });
});

it("wechselt die Klasse erst nach zwei Stichtagen in Folge, nach der Gründung sofort (§ 267 Abs. 4 HGB)", () => {
  expect(groessenklasse(m(500, 1_000), m(100, 100))).toEqual({ mindestens: "kleinst", hoechstens: "kleinst", wechsel: true });
  expect(groessenklasse(m(500, 1_000), m(460, 950))).toEqual({ mindestens: "klein", hoechstens: "klein", wechsel: false });
  // Kleiner als im Vorjahr: Die alte Klasse kann noch gelten
  expect(groessenklasse(m(100, 100), m(500, 1_000))).toEqual({ mindestens: "kleinst", hoechstens: "klein", wechsel: true });
  expect(groessenklasse(m(500, 1_000), null)).toMatchObject({ mindestens: "klein" });
});
