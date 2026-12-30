import { describe, expect, it } from "vitest";
import { ossGiltAm, type OssEintrag } from "./oss.ts";
import { ossAbmeldefrist, ossRegistrierungProblem, ossSchwelleNorm, ossTeilnahmeIm, ossWirksam } from "./oss-registrierung.ts";

const schwelle: OssEintrag = { ab: "2025-10-06", verfahren: "zielland", grund: "schwelle" };
const zurueck: OssEintrag = { ab: "2026-01-01", verfahren: "inland", grund: null };

describe("Anmeldung zum One-Stop-Shop", () => {
  it("Vor 2027 ändert sie die Steuer nicht, ab 2027 gilt mit ihr die des Ziellands (§ 3f Satz 4 UStG)", () => {
    const angemeldet = [{ von: "2025-10-06", bis: null }];
    const wirksam = ossWirksam([schwelle, zurueck], angemeldet);
    expect(wirksam).toEqual([schwelle, zurueck, { ab: "2027-01-01", verfahren: "zielland", grund: "registrierung" }]);
    expect(ossGiltAm(wirksam, "2026-12-31")).toBe(false);
    expect(ossGiltAm(wirksam, "2027-01-01")).toBe(true);
    // Nur für andere Leistungen angemeldet, ohne Eintrag zur Schwelle
    expect(ossWirksam([], [{ von: "2026-04-01", bis: null }])).toEqual([{ ab: "2027-01-01", verfahren: "zielland", grund: "registrierung" }]);
  });

  it("Nach der Abmeldung gilt wieder die deutsche Steuer, außer mit Schwelle oder erklärtem Verzicht", () => {
    const beendet = [{ von: "2027-01-01", bis: "2027-06-30" }];
    expect(ossWirksam([], beendet)).toEqual([
      { ab: "2027-01-01", verfahren: "zielland", grund: "registrierung" },
      { ab: "2027-07-01", verfahren: "inland", grund: null },
    ]);
    const verzicht: OssEintrag = { ab: "2027-01-01", verfahren: "zielland", grund: "verzicht" };
    expect(ossWirksam([verzicht], beendet)).toEqual([verzicht]);
    expect(ossWirksam([], [{ von: "2024-01-01", bis: "2026-12-31" }])).toEqual([]);
  });

  it("Eine Erklärung ist für jedes Quartal mit Anmeldung fällig", () => {
    const beendet = [{ von: "2026-05-15", bis: "2026-09-30" }];
    expect([1, 2, 3, 4].map((quartal) => ossTeilnahmeIm(beendet, { jahr: 2026, quartal }))).toEqual([false, true, true, false]);
  });

  it("Nennt die Vorschrift, die am Tag gilt", () => {
    expect(ossSchwelleNorm("2026-12-31")).toBe("§ 3a Abs. 5 Satz 3, § 3c Abs. 4 Satz 1 UStG");
    expect(ossSchwelleNorm("2027-01-01")).toBe("§ 3f UStG");
  });

  it("Abmelden geht bis 15 Tage vor dem neuen Quartal", () => {
    expect(ossAbmeldefrist("2028-01-01")).toBe("2027-12-16");
    expect(ossAbmeldefrist("2027-04-01")).toBe("2027-03-16");
  });

  it("Endet mit einem Quartal und überschneidet sich nicht", () => {
    expect(ossRegistrierungProblem([], { von: "2026-05-15", bis: null })).toBeNull();
    expect(ossRegistrierungProblem([], { von: "2026-05-15", bis: "2026-09-30" })).toBeNull();
    expect(ossRegistrierungProblem([], { von: "2026-05-15", bis: "2026-08-31" })).toContain("letzten Tag eines Quartals");
    expect(ossRegistrierungProblem([], { von: "2026-05-15", bis: "2026-03-31" })).toContain("vor der Anmeldung");
    expect(ossRegistrierungProblem([], { von: "2021-06-30", bis: null })).toContain("1. Juli 2021");
    expect(ossRegistrierungProblem([{ von: "2026-01-01", bis: "2026-06-30" }], { von: "2026-06-01", bis: null })).toContain("schon eine Anmeldung");
    expect(ossRegistrierungProblem([{ von: "2026-01-01", bis: "2026-06-30" }], { von: "2026-07-01", bis: null })).toBeNull();
  });
});
