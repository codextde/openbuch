import { describe, expect, it } from "vitest";
import { onlineHindernis } from "./online-zahlung.ts";
import { ratenStand } from "./ratenzahlung.ts";
import { einbehaltPlan, einbehaltTeile } from "./sicherheitseinbehalt.ts";

describe("Sicherheitseinbehalt: was heute zu zahlen ist", () => {
  const rechnung = { gross: 1_190_000, issueDate: "2026-09-01", dueDate: "2026-09-15" };
  const teile = (offen: number, heute: string, freigegeben: string | null = null) =>
    einbehaltTeile(ratenStand(einbehaltPlan({ amount: 59_500, dueDate: "2031-08-31" }, rechnung, freigegeben), offen), heute);

  it("lässt den Einbehalt bis zu seinem Tag weg", () => {
    const spaeter = { betrag: 59_500, faellig: "2031-08-31" };
    expect(teile(1_190_000, "2026-09-10")).toEqual({ jetzt: 1_130_500, spaeter });
    expect(teile(59_500, "2031-08-30")).toEqual({ jetzt: 0, spaeter });
    expect(teile(59_500, "2031-08-31")).toEqual({ jetzt: 59_500, spaeter: null });
    // Vorzeitig fällig gestellt, etwa gegen eine Bürgschaft
    expect(teile(59_500, "2027-01-02", "2027-01-02")).toEqual({ jetzt: 59_500, spaeter: null });
    expect(teile(0, "2026-09-10")).toEqual({ jetzt: 0, spaeter: null });
  });

  it("geht online erst, wenn neben dem Einbehalt etwas offen ist", () => {
    const hindernis = (offen: number, einbehalt: number) =>
      onlineHindernis({
        kind: "rechnung",
        storniert: false,
        abgetreten: false,
        paymentMethod: "ueberweisung",
        currency: "EUR",
        gross: 1_190_000,
        offen,
        einbehalt,
      });
    expect(hindernis(1_190_000, 59_500)).toBeNull();
    expect(hindernis(59_500, 59_500)).toBe("einbehalt");
    expect(hindernis(59_530, 59_500)).toBe("zu_klein");
    expect(hindernis(59_500, 0)).toBeNull();
  });
});
