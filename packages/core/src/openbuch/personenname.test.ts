import { describe, expect, it } from "vitest";
import { anschriftAnrede, anzeigename, briefanrede, nameAufteilen } from "./personenname.ts";

const erika = { anrede: "Frau", titel: "Dr.", vorname: "Erika", nachname: "Muster" };

describe("Name aus Teilen", () => {
  it("lässt Frau und Herr aus dem Anzeigenamen, andere Anreden nicht", () => {
    expect(anzeigename(erika)).toBe("Dr. Erika Muster");
    expect(anzeigename({ anrede: "Familie", titel: "", vorname: "", nachname: "Muster" })).toBe("Familie Muster");
    expect(anzeigename({ anrede: "Eheleute", titel: "", vorname: "Eva und Max", nachname: "Muster" })).toBe("Eheleute Eva und Max Muster");
    expect(anzeigename({ anrede: "Frau", titel: "Dr.", vorname: " ", nachname: "" })).toBe("");
  });

  it("setzt die Anrede ins Anschriftfeld, in der Sprache des Belegs", () => {
    expect(anschriftAnrede(erika)).toBe("Frau");
    expect(anschriftAnrede({ ...erika, anrede: "Herr" })).toBe("Herrn");
    expect(anschriftAnrede(erika, "en")).toBe("Ms");
    expect(anschriftAnrede({ ...erika, anrede: "Familie" })).toBe("");
    expect(anschriftAnrede({ ...erika, vorname: "", nachname: "" })).toBe("");
  });

  it("bildet die Briefanrede nur aus einer gewählten Anrede", () => {
    expect(briefanrede(erika)).toBe("Sehr geehrte Frau Dr. Muster");
    expect(briefanrede({ ...erika, anrede: "Herr", titel: "" })).toBe("Sehr geehrter Herr Muster");
    expect(briefanrede({ ...erika, anrede: "Familie", titel: "" })).toBe("Sehr geehrte Familie Muster");
    expect(briefanrede({ ...erika, anrede: "" })).toBe("");
    expect(briefanrede(erika, "en")).toBe("Dear Dr. Muster");
    expect(briefanrede({ ...erika, titel: "" }, "en")).toBe("Dear Ms Muster");
  });

  it.each([
    ["Erika Muster", { anrede: "", titel: "", vorname: "Erika", nachname: "Muster" }],
    ["Muster, Erika", { anrede: "", titel: "", vorname: "Erika", nachname: "Muster" }],
    ["Frau Prof. Dr. Erika Muster", { anrede: "Frau", titel: "Prof. Dr.", vorname: "Erika", nachname: "Muster" }],
    ["Anna Maria von der Heide", { anrede: "", titel: "", vorname: "Anna Maria", nachname: "von der Heide" }],
    ["Familie Muster", { anrede: "Familie", titel: "", vorname: "", nachname: "Muster" }],
    ["Muster", { anrede: "", titel: "", vorname: "", nachname: "Muster" }],
    ["", { anrede: "", titel: "", vorname: "", nachname: "" }],
  ])("schlägt für „%s“ eine Aufteilung vor", (name, teile) => {
    expect(nameAufteilen(name)).toEqual(teile);
  });
});
