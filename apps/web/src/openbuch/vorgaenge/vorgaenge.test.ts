import { expect, it } from "vitest";
import { emptyLine } from "../../lib/editor-lines.ts";
import { aufzaehlung, zeigtVorgaenge } from "./vorgaenge.ts";

const leer = { contactId: "k", initialId: null, kind: "rechnung" as const, lines: [emptyLine("Std.", 1900)], variant: null };

it("bietet Vorgänge nur in einer neuen, noch leeren Rechnung mit Kunde an", () => {
  expect(zeigtVorgaenge(leer)).toBe(true);
  expect(zeigtVorgaenge({ ...leer, contactId: "" })).toBe(false);
  expect(zeigtVorgaenge({ ...leer, initialId: "gespeichert" })).toBe(false);
  expect(zeigtVorgaenge({ ...leer, kind: "angebot" })).toBe(false);
  expect(zeigtVorgaenge({ ...leer, variant: "schluss" })).toBe(false);
  expect(zeigtVorgaenge({ ...leer, lines: [{ ...emptyLine("Std.", 1900), description: "Beratung" }] })).toBe(false);
});

it("zählt höchstens vier Nummern auf", () => {
  expect(aufzaehlung(["LS-1", "LS-2"])).toBe("LS-1, LS-2");
  expect(aufzaehlung(["1", "2", "3", "4", "5", "6"])).toBe("1, 2, 3, 4 und 2 weitere");
});
