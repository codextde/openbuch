import { describe, expect, it } from "vitest";
import { empfaengerZurWahl } from "../components/kontakte/EmpfaengerFelder.tsx";
import { abschlagPasst, type WeitereAnschrift } from "./empfaenger.ts";

const lena = { name: "Lena Fischer", strasse: "Ahornweg 2", plz: "50667", ort: "Köln", land: "DE" };
const paul = { ...lena, name: "Paul Kern" };

describe("Abschläge zur Schlussrechnung", () => {
  it("gehören beim gewöhnlichen Kunden zusammen, sobald der Kontakt stimmt", () => {
    const abschlag = { contactId: "k", quoteId: null };
    expect(abschlagPasst(abschlag, { contactId: "k" })).toBe(true);
    expect(abschlagPasst(abschlag, { contactId: "anderer" })).toBe(false);
  });

  it("brauchen bei der Laufkundschaft dasselbe Angebot oder denselben Empfänger", () => {
    const abschlag = { contactId: "lauf", quoteId: "q1", laufkundschaft: true, empfaenger: lena };
    expect(abschlagPasst(abschlag, { contactId: "lauf", empfaenger: paul })).toBe(false);
    expect(abschlagPasst(abschlag, { contactId: "lauf", empfaenger: { ...lena, name: "lena  FISCHER " } })).toBe(true);
    expect(abschlagPasst(abschlag, { contactId: "lauf", quoteId: "q1", empfaenger: paul })).toBe(true);
    expect(abschlagPasst({ ...abschlag, quoteId: null }, { contactId: "lauf", quoteId: null, empfaenger: null })).toBe(false);
  });
});

describe("Wahl der Rechnungsanschrift", () => {
  const buero: WeitereAnschrift = { ...lena, vorgabe: false, art: "rechnung", email: "buero@example.com" };

  it("beginnt „Andere Anschrift“ leer, auch wenn eine gespeicherte gewählt war", () => {
    expect(empfaengerZurWahl("0", [buero])).toMatchObject({ name: "Lena Fischer", email: "buero@example.com" });
    expect(empfaengerZurWahl("frei", [buero])).toMatchObject({ name: "", strasse: "", ort: "", email: "" });
    expect(empfaengerZurWahl("kontakt", [buero])).toBeNull();
  });
});
