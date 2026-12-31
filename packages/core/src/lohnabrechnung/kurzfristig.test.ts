import { describe, expect, it } from "vitest";
import { kurzfristigeTage, kurzfristigFehler, type KurzfristigEingabe, kurzfristigPruefung, monatsdurchschnitt, pauschal25Fehler } from "./kurzfristig.ts";

/*
 * Kurzfristige Beschäftigung. Beispiele mit Nummer aus den Geringfügigkeits-Richtlinien vom 5.1.2026 (Minijob-Zentrale), auf 2026
 * gelegt: Sie nennen keine Jahreszahl, die Kalendertage hängen nur in Schaltjahren davon ab.
 */

const SECHS_TAGE = [8, 8, 8, 8, 8, 8, 0];
const FUENF_TAGE = [8, 8, 8, 8, 8, 0, 0];

describe("Kalendertage (B 2.3.2)", () => {
  it.each([
    ["Beispiel 16 A", "2026-05-02", "2026-06-28", 57],
    ["Beispiel 16 B", "2026-05-02", "2026-08-03", 93],
    ["Beispiel 40 a", "2026-01-10", "2026-01-31", 22],
    ["Beispiel 40 b", "2026-04-01", "2026-04-30", 30],
    ["Beispiel 40 c", "2026-08-01", "2026-09-20", 50],
    ["Beispiel 43a a", "2026-01-02", "2026-01-25", 24],
    ["Beispiel 43a b", "2026-03-31", "2026-04-15", 16],
    ["Beispiel 43a c", "2026-05-02", "2026-07-08", 68],
    ["Beispiel 44 b", "2026-08-03", "2026-09-30", 59],
    ["Beispiel 48 a", "2026-03-02", "2026-06-15", 105],
    ["Beispiel 48 b", "2026-08-13", "2026-09-20", 38],
  ])("%s", (_, von, bis, tage) => {
    expect(kurzfristigeTage(von, bis)).toBe(tage);
  });
});

describe("Zeitgrenzen", () => {
  const pruefe = (von: string, bis: string, vorher: [string, string, number | null][] = [], landwirtschaft = false, arbeitszeit = SECHS_TAGE) =>
    kurzfristigPruefung({ von, bis, arbeitszeit, landwirtschaft, vorher: vorher.map(([v, b, arbeitstage]) => ({ von: v, bis: b, arbeitstage })) });

  it("Beispiel 37: über den Jahreswechsel länger als drei Monate und 70 Arbeitstage", () => {
    expect(pruefe("2026-11-15", "2027-03-15").ok).toBe(false);
  });

  it("Beispiel 38a: genau drei Monate mit 78 Arbeitstagen sind kurzfristig, 38b nicht mehr", () => {
    expect(pruefe("2026-05-01", "2026-07-31")).toMatchObject({ ok: true, tage: 90 });
    expect(pruefe("2026-05-01", "2026-08-04").ok).toBe(false);
  });

  it("Beispiel 40: 102 Kalendertage zusammen", () => {
    const p = pruefe("2026-08-01", "2026-09-20", [
      ["2026-01-10", "2026-01-31", 18],
      ["2026-04-01", "2026-04-30", 25],
    ]);
    expect(p).toMatchObject({ ok: false, tage: 102 });
    expect(p.arbeitstage).toBeGreaterThan(70);
  });

  it("Beispiel 43a: 108 Kalendertage zusammen, Beispiel 43b: in der Landwirtschaft bis 90 Arbeitstage", () => {
    const vorher: [string, string, number][] = [
      ["2026-01-02", "2026-01-25", 17],
      ["2026-03-31", "2026-04-15", 13],
    ];
    expect(pruefe("2026-05-02", "2026-07-08", vorher)).toMatchObject({ ok: false, tage: 108 });
    const ernte = pruefe("2026-07-02", "2026-09-08", vorher, true);
    expect(ernte).toMatchObject({ ok: true, tage: 108 });
    expect(ernte.arbeitstage).toBeLessThanOrEqual(90);
  });

  it("Beispiele 44 und 45: 57 und 59 Kalendertage überschreiten die Grenze", () => {
    expect(pruefe("2026-08-03", "2026-09-30", [["2026-05-02", "2026-06-28", 49]])).toMatchObject({ ok: false, tage: 116 });
  });

  it("Beispiele 46 und 47: Über den Jahreswechsel zählt der Teil bis Dezember mit den früheren", () => {
    expect(pruefe("2026-12-01", "2027-02-28", [["2026-06-01", "2026-08-31", 78]]).ok).toBe(false);
    expect(pruefe("2026-12-01", "2027-02-28", [["2026-07-01", "2026-08-31", null]])).toMatchObject({ ok: true, tage: 90 });
  });

  it("bis 70 Arbeitstage darf es länger als drei Monate dauern", () => {
    const zweiTage = [8, 8, 0, 0, 0, 0, 0];
    expect(pruefe("2026-01-05", "2026-08-30", [], false, zweiTage)).toMatchObject({ ok: true, arbeitstage: 68 });
    expect(pruefe("2026-01-05", "2026-09-13", [], false, zweiTage).ok).toBe(false);
  });

  it("bis 2025 galten in der Landwirtschaft drei Monate oder 70 Arbeitstage", () => {
    expect(pruefe("2025-05-01", "2025-08-10", [], true).ok).toBe(false);
    expect(pruefe("2026-05-01", "2026-08-10", [], true).ok).toBe(true);
  });
});

describe("Befristung und Berufsmäßigkeit", () => {
  const e: KurzfristigEingabe = {
    kurzfristig: { berufsmaessig: "", landwirtschaft: false, sofort: false },
    eintritt: "2026-05-02",
    austritt: "2026-06-28",
    gehalt: 600_00,
    arbeitszeit: SECHS_TAGE,
    vorher: [],
    grenze: 603_00,
  };

  it("bis zur Geringfügigkeitsgrenze zählt die Berufsmäßigkeit nicht (Beispiel 45 A)", () => {
    expect(kurzfristigFehler(e)).toBeNull();
    expect(kurzfristigFehler({ ...e, kurzfristig: { ...e.kurzfristig, berufsmaessig: "ja" } })).toBeNull();
  });

  it("darüber ist sie zu klären", () => {
    const mehr = { ...e, gehalt: 1400_00 };
    expect(kurzfristigFehler(mehr)).toContain("Beantworte die Frage");
    expect(kurzfristigFehler({ ...mehr, kurzfristig: { ...e.kurzfristig, berufsmaessig: "ja" } })).toContain("versicherungspflichtig");
    expect(kurzfristigFehler({ ...mehr, kurzfristig: { ...e.kurzfristig, berufsmaessig: "nein" } })).toBeNull();
  });

  it("ohne vereinbartes Ende ist es keine", () => {
    expect(kurzfristigFehler({ ...e, austritt: null })).toContain("Austritt");
  });

  it("der Monatsdurchschnitt verteilt auf die berührten Kalendermonate", () => {
    expect(monatsdurchschnitt(900_00, "2026-05-01", "2026-06-30")).toBe(900_00);
    // 15 von 30 Tagen im April, 31 von 31 im Mai, auf zwei Monate
    expect(monatsdurchschnitt(900_00, "2026-04-16", "2026-05-31")).toBe(675_00);
  });
});

describe("25 % pauschal (§ 40a Abs. 1 und 4 EStG)", () => {
  // Mo 4.5.2026 bis Mi 27.5.2026: 18 Arbeitstage in der Fünf-Tage-Woche, Feiertage zählen mit
  const e = {
    kurzfristig: { berufsmaessig: "" as const, landwirtschaft: false, sofort: false },
    eintritt: "2026-05-04",
    austritt: "2026-05-27",
    arbeitszeit: FUENF_TAGE,
    lohn: 2700_00,
    arbeitstage: 18,
    stunden: 144_00,
  };

  it("bis 18 Arbeitstage, 150 € je Tag und 19 € je Stunde", () => {
    expect(pauschal25Fehler(e)).toBeNull();
    expect(pauschal25Fehler({ ...e, austritt: "2026-05-28" })).toContain("18 zusammenhängende Arbeitstage");
    expect(pauschal25Fehler({ ...e, lohn: 2700_01 })).toContain("je Arbeitstag");
    expect(pauschal25Fehler({ ...e, stunden: 142_00 })).toContain("je Stunde");
  });

  it("sofort erforderlich: ohne Grenze je Tag, mit der je Stunde", () => {
    const sofort = { ...e, kurzfristig: { ...e.kurzfristig, sofort: true } };
    expect(pauschal25Fehler({ ...sofort, lohn: 2736_00 })).toBeNull();
    expect(pauschal25Fehler({ ...sofort, lohn: 2736_01 })).toContain("je Stunde");
  });

  it("ohne Arbeitszeit lässt es sich nicht prüfen", () => {
    expect(pauschal25Fehler({ ...e, arbeitszeit: [0, 0, 0, 0, 0, 0, 0] })).toContain("Arbeitszeit je Wochentag");
  });
});
