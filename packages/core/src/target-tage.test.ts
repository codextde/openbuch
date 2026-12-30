import { describe, expect, it } from "vitest";
import { ausfuehrungFuerEingang, targetTagAb, targetTagBis, istTargetTag } from "./target-tage.ts";

describe("Bankarbeitstage", () => {
  it("kennt Wochenenden und die Schließtage von TARGET, nicht aber Feiertage der Länder", () => {
    expect(istTargetTag("2026-12-24")).toBe(true);
    expect(istTargetTag("2026-12-25")).toBe(false);
    expect(istTargetTag("2027-01-01")).toBe(false);
    expect(istTargetTag("2027-03-26")).toBe(false); // Karfreitag
    expect(istTargetTag("2027-03-29")).toBe(false); // Ostermontag
    expect(istTargetTag("2027-05-06")).toBe(true); // Christi Himmelfahrt
    expect(istTargetTag("2027-01-02")).toBe(false);
  });

  it("weicht auf den Tag davor oder danach aus", () => {
    expect(targetTagBis("2027-03-29")).toBe("2027-03-25");
    expect(targetTagAb("2026-12-25")).toBe("2026-12-28");
    expect(targetTagAb("2026-12-29")).toBe("2026-12-29");
  });

  it("legt das Ausführungsdatum einen Bankarbeitstag vor den Tag des Eingangs", () => {
    expect(ausfuehrungFuerEingang("2027-02-10")).toBe("2027-02-09");
    expect(ausfuehrungFuerEingang("2027-01-11")).toBe("2027-01-08");
    // Fällig am Samstag: Das Geld muss am Freitag da sein
    expect(ausfuehrungFuerEingang("2027-01-09")).toBe("2027-01-07");
  });
});
