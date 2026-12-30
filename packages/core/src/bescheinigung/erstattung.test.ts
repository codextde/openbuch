import { describe, expect, it } from "vitest";
import { sozialversicherung } from "../sozialversicherung/index.ts";
import {
  type ErstattungBlatt,
  type ErstattungEingabe,
  erstattung,
  erstattungAbschnitte,
  laufenderArbeitgeberanteil,
  lohnDerZeit,
  nachVerhaeltnis,
  rvGrenze,
} from "./index.ts";

/* Beispiele aus den Grundsätzlichen Hinweisen des GKV-Spitzenverbandes zum Ausgleichsverfahren vom 19.11.2019 (Werte 2019) */

const u1 = (teil: Partial<ErstattungEingabe>): ErstattungEingabe => ({
  art: "krank",
  fortgezahlt: 0,
  monatslohn: 0,
  grenze: 6700_00,
  begrenzt: true,
  arbeitgeberanteil: 0,
  regel: "ohne",
  pauschalsatz: 0,
  satz: 80_00,
  ...teil,
});

describe("Erstattung nach U1", () => {
  const arbeitstage = { methode: "arbeitstage" as const, arbeitszeit: [8, 8, 8, 8, 8, 0, 0] };

  it("Beispiel 2: über der Grenze anteilig, nicht je Tag", () => {
    expect(erstattung(u1({ fortgezahlt: 1600_00, monatslohn: 6720_00 }))).toEqual({ beruecksichtigt: 1595_24, arbeitgeberanteil: 0, betrag: 1276_19 });
  });

  it("ohne eine solche Regel in der Satzung zählt der ganze Lohn, ebenso ohne bekannte Grenze (Abschnitte 1.6.2 und 3.2.2)", () => {
    const e = u1({ fortgezahlt: 1600_00, monatslohn: 6720_00 });
    for (const ganz of [{ begrenzt: false }, { grenze: null }])
      expect(erstattung({ ...e, ...ganz })).toMatchObject({ beruecksichtigt: 1600_00, betrag: 1280_00 });
  });

  it("kennt die Grenze ab 2025, anteilig nach Versicherungstagen", () => {
    expect([rvGrenze(2025, 30), rvGrenze(2026, 30), rvGrenze(2026, 15), rvGrenze(2024, 30)]).toEqual([8050_00, 8450_00, 4225_00, null]);
  });

  it("Beispiel 3: unter der Grenze ganz", () => {
    expect(erstattung(u1({ fortgezahlt: 238_10, monatslohn: 5000_00 }))).toEqual({ beruecksichtigt: 238_10, arbeitgeberanteil: 0, betrag: 190_48 });
  });

  it("Beispiel 4: endet der Lohn im Monat, zählt die Grenze für die Tage mit Versicherung", () => {
    const e = u1({ fortgezahlt: 6233_33, monatslohn: 6233_33, grenze: 5583_33, satz: 50_00 });
    expect(erstattung(e)).toEqual({ beruecksichtigt: 5583_33, arbeitgeberanteil: 0, betrag: 2791_67 });
  });

  it("nimmt Arbeitgeberanteile tatsächlich oder pauschal dazu", () => {
    const e = { fortgezahlt: 1000_00, monatslohn: 4000_00, arbeitgeberanteil: 840_00, pauschalsatz: 20_00 };
    expect(erstattung(u1({ ...e, regel: "tatsaechlich" }))).toMatchObject({ arbeitgeberanteil: 210_00, betrag: 968_00 });
    expect(erstattung(u1({ ...e, regel: "pauschal" }))).toMatchObject({ arbeitgeberanteil: 200_00, betrag: 960_00 });
  });

  it("rechnet den Lohn der Zeit nach der Methode des Betriebs", () => {
    const zeit = { von: "2026-09-07", bis: "2026-09-11" };
    // September 2026 hat 22 Arbeitstage und 30 Kalendertage
    expect(lohnDerZeit(4400_00, zeit, arbeitstage)).toBe(1000_00);
    expect(lohnDerZeit(4400_00, zeit, { methode: "kalendertage", arbeitszeit: [] })).toBe(733_33);
    expect(lohnDerZeit(4400_00, { von: "2026-09-01", bis: "2026-09-30" }, arbeitstage)).toBe(4400_00);
  });
});

describe("Erstattung nach U2", () => {
  it("Beispiele 8 bis 10: Beiträge nach dem Verhältnis zum ganzen Lohn des Monats", () => {
    expect(nachVerhaeltnis(7000_00, 6700_00, 14_000_00)).toBe(3350_00);
    expect(nachVerhaeltnis(500_00, 6700_00, 14_000_00)).toBe(239_29);
    expect(nachVerhaeltnis(1000_00, 4537_50, 4600_00)).toBe(986_41);
  });

  it("erstattet den Lohn im Beschäftigungsverbot ohne Grenze und den Zuschuss ganz", () => {
    const verbot = u1({
      art: "beschaeftigungsverbot",
      fortgezahlt: 7000_00,
      monatslohn: 14_000_00,
      arbeitgeberanteil: 1500_00,
      regel: "tatsaechlich",
      satz: 100_00,
    });
    expect(erstattung(verbot)).toEqual({ beruecksichtigt: 7000_00, arbeitgeberanteil: 750_00, betrag: 7750_00 });
    expect(erstattung(u1({ art: "mutterschutz", fortgezahlt: 849_24 }))).toEqual({ beruecksichtigt: 849_24, arbeitgeberanteil: 0, betrag: 849_24 });
  });
});

it("Arbeitgeberanteile ohne Umlagen und ohne den Teil einer Einmalzahlung", () => {
  const person = {
    personengruppe: "beschaeftigt" as const,
    entgelt: 3500_00,
    kv: { art: "gesetzlich" as const, zusatzbeitrag: 290 },
    pflege: { kinderlosenzuschlag: false, kinderUnter25: 0 },
    sachsen: false,
    umlagen: { u1: 160, u2: 44 },
  };
  const bisher = { kv: 7000_00, pv: 7000_00, rvAv: 7000_00 };
  const [ohne, mit] = [
    sozialversicherung(2026, person),
    sozialversicherung(2026, { ...person, einmalzahlung: { betrag: 1000_00, svTage: 90, bisher, maerz: false, vereinbart: true } }),
  ];
  if (!ohne.ok || !mit.ok) throw new Error("nicht gerechnet");
  const umlagen = ohne.umlagen.u1 + ohne.umlagen.u2 + ohne.umlagen.insolvenzgeld;
  expect(laufenderArbeitgeberanteil(ohne)).toBe(ohne.arbeitgeber - umlagen);
  expect(Math.abs(laufenderArbeitgeberanteil(mit) - laufenderArbeitgeberanteil(ohne))).toBeLessThanOrEqual(2);
});

it("nennt die Felder des Antrags und was fehlt", () => {
  const blatt: ErstattungBlatt = {
    art: "krank",
    von: "2026-09-07",
    bis: "2026-09-11",
    beginn: "2026-09-07",
    ende: "2026-09-11",
    letzterArbeitstag: "2026-09-04",
    angaben: { ursache: "dritte" },
    fortgezahlt: 1000_00,
    monatslohn: 4400_00,
    satz: 80_00,
    beruecksichtigt: 1000_00,
    arbeitgeberanteil: 0,
    betrag: 800_00,
    stundenlohn: null,
    ausfall: { menge: 5_00, einheit: "Arbeitstage" },
    wochenstunden: 40_00,
    tagesstunden: 0,
    zuschuss: null,
    iban: "DE89370400440532013000",
  };
  const felder = erstattungAbschnitte(blatt).flatMap((a) => a.felder);
  const wert = (name: string) => felder.find((f) => f.name === name);
  expect(wert("Ausgefallene Zeit")?.wert).toBe("5,00");
  expect(wert("Abtretung nach § 5 AAG")?.wert).toBe("ja");
  expect(wert("Erstattungsbetrag")?.wert).toBe("800,00");
  expect(wert("Arbeitszeit am Tag")?.fehlt).toBe(true);
  const verbot = erstattungAbschnitte({ ...blatt, art: "beschaeftigungsverbot", angaben: { verbot: "aerztlich", teilweise: true, termin: "2026-12-24" } });
  expect(verbot[0]!.felder.at(-2)?.wert).toBe("teilweise, ärztliches Attest");
  expect(erstattungAbschnitte({ ...blatt, art: "mutterschutz", angaben: {} })[1]!.felder).toHaveLength(1);
});
