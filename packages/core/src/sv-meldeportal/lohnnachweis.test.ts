import { describe, expect, it } from "vitest";
import type { DeuevMeldung } from "./abschnitte.ts";
import { lohnnachweise } from "./lohnnachweis.ts";
import type { SvAbrechnung, SvPerson } from "./typen.ts";
import { type LohnEnde, uvTeile } from "./lohn-ende.ts";
import { type UvAngaben, uvMeldungen, type WeitereEingabe } from "./uv.ts";
import { UV_TRAEGER, uvHoechstbetrag } from "./uv-traeger.ts";
import { nachGewicht, type UvZuordnung } from "./uv-verteilung.ts";

const TARIF = [
  { id: "a", nummer: "1311", name: "Medientechnik", abJahr: 2024, bisJahr: null },
  { id: "b", nummer: "1900", name: "Verwaltung", abJahr: 2024, bisJahr: null },
];

const uv = (extra: Partial<UvAngaben> = {}): UvAngaben => ({
  betriebsnummer: "37916971",
  unternehmensnummer: "029573442933001",
  tarifstellen: TARIF,
  hoechstbetrag: () => 96_000_00,
  ...extra,
});

const person = (nachname: string, eintritt: string, austritt: string | null, art: "beschaeftigt" | "ggf" = "beschaeftigt") =>
  ({
    personalnummer: 1,
    vorname: "Max",
    nachname,
    personengruppe: "101",
    beitragsgruppen: "1111",
    taetigkeitsschluessel: "431143112",
    krankenkasseBetriebsnummer: "15027365",
    lohn: { art, eintritt, austritt, kv: { art: "gesetzlich", zusatzbeitrag: 290 }, minijob: { rvBefreit: false, pauschsteuer: true } },
  }) as unknown as SvPerson;

function eingabe(
  p: SvPerson,
  monate: Record<number, number>,
  extra: Partial<WeitereEingabe> & { zuordnung?: UvZuordnung["anteile"]; jahr?: number } = {},
): WeitereEingabe {
  const { zuordnung, jahr = 2026, ...rest } = extra;
  return {
    employeeId: p.nachname,
    person: p,
    abrechnungen: Object.entries(monate).map(([monat, svBrutto]) => ({ jahr, monat: Number(monat), person: p, svBrutto, sv: {} }) as unknown as SvAbrechnung),
    zahltage: [],
    steuernummer: "",
    uv: uv(),
    uvZuordnungen: zuordnung ? [{ ab: "2024-01-01", anteile: zuordnung }] : [],
    stunden: () => 140_00,
    ...rest,
  };
}

/** Ein Ende im Jahr, wie es Lohn › Beenden oder umziehen einträgt */
const mitEnden = (enden: LohnEnde[], monate: { monat: number; austritt: string | null }[]) => (jahr: number) => uvTeile(enden, jahr, "029573442933001", monate);

const jeMonat = (betrag: number, von = 1, bis = 12) => Object.fromEntries(Array.from({ length: bis - von + 1 }, (_, i) => [von + i, betrag]));
const werte = (m: DeuevMeldung, titel: string) => m.abschnitte.find((a) => a.titel.startsWith(titel))!.felder.map((f) => (f.fehlt ? null : f.wert));
const A = [{ tarifstelle: "a", anteil: 10_000 }];
const HALB = [
  { tarifstelle: "a", anteil: 5_000 },
  { tarifstelle: "b", anteil: 5_000 },
];

describe("Lohnnachweis (§ 165 SGB VII, § 99 SGB IV)", () => {
  // DGUV, Verfahrensbeschreibung 2.4, Anlage 9, Kapitel 2.2.4: Max Musterbau
  it("nennt nach dem Ende der letzten Beschäftigung 18.000 € und 840 Stunden mit dem Grund UV07", () => {
    const teile = mitEnden([{ art: "ohne-beschaeftigte", tag: "2025-06-30" }], [{ monat: 6, austritt: "2025-06-30" }]);
    const bau = uv({ tarifstellen: [{ id: "x", nummer: "100", name: "Bauwerksbau", abJahr: 2024, bisJahr: null }], teile });
    const e = eingabe(person("Musterbau", "2024-01-01", "2025-06-30"), jeMonat(3_000_00, 1, 6), { jahr: 2025, uv: bau });
    const [m] = lohnnachweise([e], bau, "40506070");
    expect(m).toMatchObject({ grund: "UV07", frist: "2025-08-11", vollstaendig: true });
    expect(werte(m!, "Meldung")).toEqual(["2025", "UV07", "01.01.2025", "30.06.2025", "1"]);
    expect(werte(m!, "Gefahrtarifstelle 100")).toEqual(["100", "18000", "840", "1"]);
    expect(uvMeldungen(e)[0]).toMatchObject({ anlass: "2025-06-30", frist: "2025-08-11" });
  });

  it("zählt jede veranlagte Tarifstelle, auch ohne Versicherte, und jede Person einmal", () => {
    const personen = [
      eingabe(person("Eins", "2026-01-01", null), jeMonat(4_000_00), { zuordnung: A }),
      eingabe(person("Zwei", "2026-03-10", null), jeMonat(1_000_33, 3), { zuordnung: A }),
      eingabe(person("Chef", "2026-01-01", null, "ggf"), jeMonat(9_000_00)),
    ];
    const [m] = lohnnachweise(personen, uv(), "13245768");
    expect(m).toMatchObject({ grund: "UV01", frist: "2027-02-16", vollstaendig: true, gegenstand: "lohnnachweis:betrieb:2026" });
    expect(werte(m!, "Meldung").at(-1)).toBe("2");
    // 48.000 € und 10.003,30 € auf volle Euro
    expect(werte(m!, "Gefahrtarifstelle 1311")).toEqual(["1311", "58003", String(12 * 140 + 10 * 140), "2"]);
    expect(werte(m!, "Gefahrtarifstelle 1900")).toEqual(["1900", "0", "0", "0"]);
  });

  it("begrenzt über alle Tarifstellen zusammen auf den Höchstbetrag, ohne ihn für ein Teiljahr zu kürzen", () => {
    const e = eingabe(person("Viel", "2026-07-01", null), jeMonat(20_000_00, 7), { zuordnung: HALB });
    const [m] = lohnnachweise([e], uv(), "13245768");
    expect(werte(m!, "Gefahrtarifstelle 1311")[1]).toBe("48000");
    expect(werte(m!, "Gefahrtarifstelle 1900")[1]).toBe("48000");
    expect(werte(m!, "Meldung").at(-1)).toBe("1");
  });

  it("verteilt nach der Zuordnung des Monats", () => {
    const e = eingabe(person("Wechsel", "2026-01-01", null), jeMonat(1_000_00), {
      uvZuordnungen: [
        { ab: "2025-05-01", anteile: A },
        { ab: "2026-07-01", anteile: HALB },
      ],
    });
    const [m] = lohnnachweise([e], uv(), "13245768");
    expect(werte(m!, "Gefahrtarifstelle 1311")).toEqual(["1311", "9000", String(6 * 140 + 6 * 70), "1"]);
    expect(werte(m!, "Gefahrtarifstelle 1900")).toEqual(["1900", "3000", "420", "1"]);
  });

  it("nennt Personen ohne Zuordnung und Monate ohne Abrechnung, statt eine Summe zu zeigen", () => {
    const [ohne] = lohnnachweise([eingabe(person("Offen", "2026-01-01", null), jeMonat(1_000_00))], uv(), "13245768");
    expect(ohne).toMatchObject({ vollstaendig: false });
    expect(ohne!.hinweise.join(" ")).toContain("Ohne Gefahrtarifstelle: Max Offen");
    const [luecke] = lohnnachweise([eingabe(person("Luecke", "2026-01-01", null), jeMonat(1_000_00, 1, 11), { zuordnung: A })], uv(), "13245768");
    expect(werte(luecke!, "Gefahrtarifstelle 1311")[1]).toBeNull();
    expect(luecke!.hinweise.join(" ")).toContain("Max Luecke (12/2026)");
    const [jahr] = lohnnachweise([eingabe(person("Jahr", "2026-01-01", null), { 1: 1, 3: 1, 4: 1, 7: 1, 8: 1, 9: 1 }, { zuordnung: A })], uv(), "13245768");
    expect(jahr!.hinweise.join(" ")).toContain("Max Jahr (2, 5, 6, 10 bis 12/2026)");
  });

  it("lässt nach einem Programmwechsel die Monate davor weg, zählt ihr Entgelt aber für den Höchstbetrag", () => {
    const e = eingabe(person("Wechsel", "2026-01-01", null), jeMonat(10_000_00, 7), {
      zuordnung: A,
      vortrag: () => ({ bisMonat: 6, rvEntgelt: null, uvEntgelt: 60_000_00, uvStunden: 900_00 }),
    });
    const [m] = lohnnachweise([e], uv(), "13245768");
    expect(werte(m!, "Gefahrtarifstelle 1311")).toEqual(["1311", "36000", "840", "1"]);
    expect(m!.hinweise.join(" ")).toContain("UV06");
    // Die Jahresmeldung der Person umfasst das ganze Jahr
    expect(werte(uvMeldungen(e)[0]!, "Unfallversicherung").slice(2)).toEqual(["1311", "96000", "1740"]);
  });

  /** Zehn Monate mit 1.000 € und 140 Stunden, das Ende dazu und wer nach Mai wieder angefangen hat */
  function nachEnde(enden: LohnEnde[], personen: [string, string, string | null, number, number][], extra: Partial<WeitereEingabe> = {}) {
    const monate = personen.flatMap(([, , austritt, von, bis]) => Array.from({ length: bis - von + 1 }, (_, i) => ({ monat: von + i, austritt })));
    const angaben = uv({ teile: mitEnden(enden, monate) });
    const eingaben = personen.map(([name, eintritt, austritt, von, bis]) =>
      eingabe(person(name, eintritt, austritt), jeMonat(1_000_00, von, bis), { zuordnung: A, uv: angaben, ...extra }),
    );
    return { nachweise: lohnnachweise(eingaben, angaben, "13245768"), meldungen: eingaben.flatMap(uvMeldungen) };
  }
  const NEU = "061234567890001";

  it("rechnet bei der Insolvenz bis zum Tag vor dem Beschluss und lässt einen angebrochenen Monat offen", () => {
    const fall = (tag: string) =>
      nachEnde([{ art: "insolvenz", tag, unternehmensnummer: NEU }], [["Rest", "2026-01-01", "2026-10-31", 1, 10]]).nachweise.map((n) => [
        ...werte(n, "Meldung").slice(1, 4),
        werte(n, "Gefahrtarifstelle 1311")[1],
      ]);
    expect(fall("2026-09-01")).toEqual([
      ["UV08", "01.01.2026", "31.08.2026", "8000"],
      ["UV01", "01.09.2026", "31.10.2026", "2000"],
    ]);
    expect(fall("2026-08-15")).toEqual([
      ["UV08", "01.01.2026", "14.08.2026", null],
      ["UV01", "15.08.2026", "31.10.2026", null],
    ]);
  });

  // DGUV 2.4, Anlage 9, Nr. 3.2.2: zwei Lohnnachweise; je Nummer auch eine UV-Jahresmeldung
  it("meldet nach der Insolvenz den Rest des Jahres unter der neuen Unternehmensnummer", () => {
    const insolvenz: LohnEnde = { art: "insolvenz", tag: "2026-07-01", unternehmensnummer: NEU };
    const personen: [string, string, string | null, number, number][] = [
      ["Bleibt", "2025-01-01", null, 1, 12],
      ["Ging", "2025-01-01", "2026-05-31", 1, 5],
    ];
    const { nachweise, meldungen } = nachEnde([insolvenz], personen, { stundenJahr: () => 1_000_00 });
    expect(nachweise.map((n) => [n.gegenstand, n.grund, n.frist, werte(n, "Anmelde")[2], werte(n, "Gefahrtarifstelle 1311")])).toEqual([
      ["lohnnachweis:betrieb:2026", "UV08", "2026-08-11", "029573442933001", ["1311", "11000", "1500", "2"]],
      ["lohnnachweis:betrieb:2026:neu", "UV01", "2027-02-16", NEU, ["1311", "6000", "500", "1"]],
    ]);
    const jahr = (n: DeuevMeldung) => [n.titel, ...werte(n, "Unfallversicherung").slice(1)];
    expect(meldungen.map(jahr)).toEqual([
      ["UV-Jahresmeldung 2026 Max Bleibt, bis 30.06.2026", "029573442933001", "1311", "6000", "500"],
      ["UV-Jahresmeldung 2026 Max Bleibt, ab 01.07.2026", NEU, "1311", "6000", "500"],
      ["UV-Jahresmeldung 2026 Max Ging, bis 30.06.2026", "029573442933001", "1311", "5000", "1000"],
    ]);
    // Schließt der Betrieb später, endet damit der zweite Nachweis; ohne neue Nummer fehlt sie in ihm
    const [, zweiter] = nachEnde(
      [
        { ...insolvenz, unternehmensnummer: "" },
        { art: "schliessung", tag: "2026-09-30" },
      ],
      [["Bleibt", "2025-01-01", "2026-09-30", 1, 9]],
    ).nachweise;
    expect([zweiter!.grund, werte(zweiter!, "Anmelde")[2], werte(zweiter!, "Gefahrtarifstelle 1311")[1]]).toEqual(["UV05", null, "3000"]);
  });

  it("zählt den Höchstbetrag über beide Teile", () => {
    const { nachweise } = nachEnde([{ art: "insolvenz", tag: "2026-07-01", unternehmensnummer: NEU }], [["Viel", "2025-01-01", null, 1, 12]], {
      uv: uv({ hoechstbetrag: () => 8_000_00 }),
    });
    expect(nachweise.map((n) => werte(n, "Gefahrtarifstelle 1311")[1])).toEqual(["6000", "2000"]);
  });

  // DGUV 2.4, S. 21/22: Stornierung bei erneuter Einstellung nach UV06 oder UV07; S. 16: nach abgelehntem Insolvenzantrag
  it("lässt ein Ende nicht gelten, wenn es danach wieder Lohn gibt, und verlangt die Stornierung", () => {
    const wieder: [string, string, string | null, number, number][] = [
      ["Alt", "2025-01-01", "2026-05-31", 1, 5],
      ["Neu", "2026-09-01", null, 9, 12],
    ];
    const faelle: [LohnEnde, string][] = [
      [{ art: "ohne-beschaeftigte", tag: "2026-05-31" }, "UV07"],
      [{ art: "insolvenz", tag: "2026-06-01", abgelehnt: true }, "UV08"],
    ];
    for (const [ende, grund] of faelle) {
      const { nachweise, meldungen } = nachEnde([ende], wieder);
      expect(nachweise.map((n) => [n.gegenstand, n.grund, werte(n, "Gefahrtarifstelle 1311")])).toEqual([
        ["lohnnachweis:betrieb:2026", "UV01", ["1311", "9000", "1260", "2"]],
      ]);
      expect(nachweise[0]!.hinweise.join()).toContain(`mit dem Grund ${grund} gilt nicht mehr: Storniere ihn sofort`);
      expect(meldungen.map((m) => werte(m, "Unfallversicherung")[3])).toEqual(["5000", "4000"]);
    }
    // Eine Zahlung nach dem Austritt ändert den Betrag, nicht den Grund
    const nachgezahlt = nachEnde([{ art: "ohne-beschaeftigte", tag: "2026-05-31" }], [["Alt", "2025-01-01", "2026-05-31", 1, 6]]).nachweise;
    expect(nachgezahlt.map((n) => [n.grund, werte(n, "Gefahrtarifstelle 1311")[1]])).toEqual([["UV07", "6000"]]);
  });
});

describe("Träger außerhalb des Verfahrens", () => {
  it("landwirtschaftliche BG: kein Lohnnachweis, UV-Jahresmeldung mit A08 und ohne Entgelt", () => {
    const land = uv({ betriebsnummer: "47009510", unternehmensnummer: "", tarifstellen: [] });
    const e = eingabe(person("Hof", "2026-01-01", null), jeMonat(1_000_00), { uv: land });
    expect(lohnnachweise([e], land, "13245768")).toEqual([]);
    expect(werte(uvMeldungen(e)[0]!, "Unfallversicherung")).toEqual(["47009510", "A08", "0"]);
  });
});

describe("Höchstjahresarbeitsverdienst und Aufteilung", () => {
  it("nimmt den Betrag des Trägers für das Jahr, sonst den eigenen", () => {
    expect(uvHoechstbetrag("14066582", 2026, 1)).toBe(94_920_00);
    expect(uvHoechstbetrag("14066582", 2027, 1)).toBe(99_120_00);
    expect(uvHoechstbetrag("14066582", 2030, 100_000_00)).toBe(100_000_00);
    expect(uvHoechstbetrag("99999999", 2026, null)).toBeNull();
    // Mindestens das Doppelte der Bezugsgröße (§ 85 Abs. 2 SGB VII): 2026 94.920 €, 2027 99.120 €
    for (const t of Object.values(UV_TRAEGER)) if (t.hoechst) expect(t.hoechst[2026]).toBeGreaterThanOrEqual(94_920);
  });

  it("verliert beim Teilen keinen Cent", () => {
    expect(nachGewicht(100, [3_333, 3_333, 3_334])).toEqual([33, 33, 34]);
    expect(nachGewicht(1, [5_000, 5_000])).toEqual([1, 0]);
  });
});
