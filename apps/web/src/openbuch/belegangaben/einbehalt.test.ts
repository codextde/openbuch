import { describe, expect, it } from "vitest";
import { einbehaltEingabe, einbehaltStand, einbehaltVorschlag, OHNE_EINBEHALT } from "./einbehalt.ts";

const rechnung = { gross: 11_900_00, dueDate: "2026-09-15" };

describe("Sicherheitseinbehalt im Editor", () => {
  it("schlägt 5 % und fünf Jahre nach der Leistung vor (§ 634a Abs. 1 Nr. 2 BGB)", () => {
    expect(einbehaltVorschlag("2026-08-31")).toEqual({ hoehe: "5 %", faellig: "2031-08-31" });
    expect(einbehaltVorschlag("2028-02-29")?.faellig).toBe("2033-02-28");
    expect(einbehaltVorschlag("")?.faellig).toBe("");
  });

  it("rechnet Prozent auf die Leistung und nimmt einen Betrag, wie er ist", () => {
    expect(einbehaltStand({ hoehe: "5 %", faellig: "2031-08-31" }, 35_700_00, rechnung)).toEqual({
      extras: { retentionPercent: 500, retentionAmount: 1_785_00, retentionDue: "2031-08-31" },
      hoehe: null,
      faellig: null,
    });
    expect(einbehaltStand({ hoehe: "1.000,00", faellig: "2031-08-31" }, 35_700_00, rechnung).extras).toMatchObject({
      retentionPercent: null,
      retentionAmount: 1_000_00,
    });
  });

  it("zeigt den Fehler an dem Feld, das ihn auslöst", () => {
    expect(einbehaltStand({ hoehe: "viel", faellig: "2031-08-31" }, 100_00, rechnung)).toMatchObject({
      extras: OHNE_EINBEHALT,
      faellig: null,
      hoehe: expect.any(String),
    });
    expect(einbehaltStand({ hoehe: "5 %", faellig: "" }, 100_00, rechnung)).toMatchObject({ hoehe: null, faellig: expect.stringContaining("Wähle den Tag") });
    expect(einbehaltStand({ hoehe: "5 %", faellig: "2026-09-15" }, 100_00, rechnung)).toMatchObject({
      hoehe: null,
      faellig: expect.stringContaining("erst nach der Rechnung"),
    });
    expect(einbehaltStand({ hoehe: "5 %", faellig: "2031-08-31" }, 100_00, { ...rechnung, skonto: [{}] }).hoehe).toContain("Skonto");
    // Ohne Positionen lässt sich der Entwurf speichern
    expect(einbehaltStand({ hoehe: "5 %", faellig: "2031-08-31" }, 0, { ...rechnung, gross: 0 }).hoehe).toBeNull();
  });

  it("liest Gespeichertes zurück in die Eingabe", () => {
    expect(einbehaltEingabe(OHNE_EINBEHALT)).toBeNull();
    expect(einbehaltEingabe({ retentionPercent: null, retentionAmount: 1_000_00, retentionDue: "2031-08-31" })).toEqual({
      hoehe: "1.000,00",
      faellig: "2031-08-31",
    });
  });
});
