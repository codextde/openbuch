import { describe, expect, it } from "vitest";
import { gewinnermittlungImJahr } from "./gewinnermittlung.ts";
import { isKapitalgesellschaft, isPersonengesellschaft, ownerLabels, privatZulaessig, RECHTSFORM_KEYS, rechtsformBuchungsgleich } from "./rechtsform.ts";

describe("Rechtsform", () => {
  it("kennt einen Privatanteil im Einzelunternehmen einschließlich e.K. und in der GbR (#1975, #639, #677)", () => {
    expect(RECHTSFORM_KEYS.filter(privatZulaessig)).toEqual(["einzelunternehmen", "ek", "gbr", "partg", "ohg", "kg", "gmbh_co_kg"]);
  });

  it("GmbH, UG, eG und Limited sind Körperschaften, Einzelunternehmen und Personengesellschaften nicht", () => {
    expect(RECHTSFORM_KEYS.filter(isKapitalgesellschaft)).toEqual(["gmbh", "ug", "eg", "ltd"]);
    expect(RECHTSFORM_KEYS.filter(isPersonengesellschaft)).toEqual(["gbr", "partg", "ohg", "kg", "gmbh_co_kg"]);
  });

  it("bilanziert OHG und KG immer, GbR und PartG erst ab dem Bilanzbeginn", () => {
    for (const rechtsform of ["ohg", "kg", "gmbh_co_kg"] as const) expect(gewinnermittlungImJahr({ rechtsform }, 2026)).toBe("bilanz");
    for (const rechtsform of ["gbr", "partg"] as const) {
      expect(gewinnermittlungImJahr({ rechtsform }, 2026)).toBe("euer");
      expect(gewinnermittlungImJahr({ rechtsform, bilanzAbJahr: 2026, bilanzEinstieg: "wechsel" }, 2026)).toBe("bilanz");
    }
    // Aus der GbR mit EÜR bis 2025 ist 2026 eine OHG geworden: 2025 bleibt EÜR
    expect(gewinnermittlungImJahr({ rechtsform: "ohg", bilanzAbJahr: 2026, bilanzEinstieg: "wechsel" }, 2025)).toBe("euer");
  });

  it("erlaubt mit Buchungen nur Wechsel, nach denen die Konten gleich bleiben", () => {
    expect(rechtsformBuchungsgleich("gbr", "partg")).toBe(true);
    expect(rechtsformBuchungsgleich("ohg", "gmbh_co_kg")).toBe(true);
    expect(rechtsformBuchungsgleich("gbr", "ohg")).toBe(false);
    expect(rechtsformBuchungsgleich("gbr", "ohg", true)).toBe(true);
    expect(rechtsformBuchungsgleich("ohg", "gmbh", true)).toBe(false);
    expect(rechtsformBuchungsgleich("einzelunternehmen", "ohg", true)).toBe(false);
  });

  it("nennt Geld vom und an den Inhaber je nach Rechtsform", () => {
    expect(ownerLabels("einzelunternehmen").bank).toBe("Privat (Entnahme oder Einlage)");
    expect(ownerLabels("gmbh").bank).toBe("Gesellschafter (Verrechnungskonto)");
    expect(ownerLabels("ug").cashOut).toBe("An den Gesellschafter");
  });
});
