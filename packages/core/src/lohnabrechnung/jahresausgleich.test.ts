import { describe, expect, it } from "vitest";
import { lohnBuchung } from "../lohn-buchung.ts";
import type { Lohnposten } from "../lohnarten.ts";
import { type AusgleichMonat, erstatteteSteuern, grossbuchstabenU, jahresausgleich, lohnabrechnung, type LohnStammdaten } from "./index.ts";

/**
 * Lohnsteuer-Jahresausgleich (§ 42b EStG). Lohnsteuer je Monat und für das Jahr aus dem BMF-Steuerrechner 2026 (Abruf vom
 * 30.12.2026, StKl I, KVZ 2,9, PVZ 1, R 1): 3.000 € im Monat 293,08 €, 5.000 € 782,41 €, 48.000 € im Jahr 6.294,00 €.
 */

const LENA: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2025-03-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: "ev",
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

const gehalt = (monat: number) => (monat <= 6 ? 3000_00 : 5000_00);

function monat(m: number, s: LohnStammdaten = LENA, mehr: Partial<AusgleichMonat> = {}): AusgleichMonat {
  const r = lohnabrechnung({ jahr: 2026, monat: m, stammdaten: { ...s, monatsgehalt: gehalt(m) }, bundesland: "HB" });
  if (!r.ok) throw new Error(r.meldung);
  return { ...r, monat: m, stammdaten: s, zuschuss: 0, ...mehr };
}
const monate = (bis: number, s?: LohnStammdaten) => Array.from({ length: bis }, (_, i) => monat(i + 1, s));

const eingabe = (liste: AusgleichMonat[], mehr = {}) => ({
  jahr: 2026,
  bundesland: "HB" as const,
  eintritt: LENA.eintritt,
  austritt: null,
  monate: liste,
  unterbrechungen: 0,
  ...mehr,
});
const gruende = (liste: AusgleichMonat[], mehr = {}) => {
  const r = jahresausgleich(eingabe(liste, mehr));
  return r.ok ? [] : r.gruende;
};
const mit = (ab: number, anders: Partial<LohnStammdaten>) => monate(12).map((m) => (m.monat >= ab ? { ...m, stammdaten: { ...m.stammdaten, ...anders } } : m));

describe("Lohnsteuer-Jahresausgleich", () => {
  it("erstattet, was die Monate mehr einbehalten haben als die Jahressteuer", () => {
    expect(jahresausgleich(eingabe(monate(12)))).toEqual({
      ok: true,
      arbeitslohn: 48_000_00,
      erhoben: { lohnsteuer: 6 * 293_08 + 6 * 782_41, soli: 0, kirchensteuer: 6 * 26_37 + 6 * 70_41 },
      jahressteuer: { lohnsteuer: 6294_00, soli: 0, kirchensteuer: 566_46 },
      erstattung: { lohnsteuer: 158_94, soli: 0, kirchensteuer: 14_22 },
    });
  });

  it("steht mit der Abrechnung für Dezember nach dem Netto und mindert in der Buchung die Lohnsteuer", () => {
    const dezember = { jahr: 2026, monat: 12, stammdaten: { ...LENA, monatsgehalt: 5000_00 }, bundesland: "HB" as const };
    const ohne = lohnabrechnung(dezember);
    const r = lohnabrechnung({ ...dezember, jahresausgleich: { monate: monate(11), unterbrechungen: 0 } });
    if (!r.ok || !ohne.ok) throw new Error("nicht gerechnet");
    expect(r.auszahlung).toBe(ohne.auszahlung + 158_94 + 14_22);
    expect(r).toMatchObject({ lohnsteuer: ohne.lohnsteuer, netto: ohne.netto });
    expect(erstatteteSteuern(r.bestandteile)).toEqual({ lohnsteuer: 158_94, soli: 0, kirchensteuer: 14_22 });
    const buchung = lohnBuchung(
      { ...r, art: "beschaeftigt", svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 },
      "SKR03",
      "gmbh",
    );
    if (!buchung.ok) throw new Error(buchung.meldung);
    expect(buchung.lines.find((l) => l.account === "1741")?.credit).toBe(782_41 + 70_41 - 158_94 - 14_22);
    expect(buchung.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBe(0);
  });

  it("rechnet die Kirchensteuer bei Austritt und Eintritt im Jahr nur für die Monate der Mitgliedschaft", () => {
    const ohne = (m: AusgleichMonat) => ({ ...m, stammdaten: { ...m.stammdaten, konfession: null }, kirchensteuer: 0 });
    // Gleicher Lohn in jedem Monat: Die einbehaltene Kirchensteuer stimmt, zu erstatten ist nichts
    const gleich = Array.from({ length: 12 }, (_, i) => ({ ...monat(1), monat: i + 1 }));
    const jahr = jahresausgleich(eingabe(gleich));
    if (!jahr.ok) throw new Error("nicht gerechnet");
    for (const liste of [gleich.map((m) => (m.monat > 6 ? ohne(m) : m)), gleich.map((m) => (m.monat <= 6 ? ohne(m) : m))]) {
      const r = jahresausgleich(eingabe(liste));
      expect(r).toMatchObject({ jahressteuer: { kirchensteuer: Math.floor(jahr.jahressteuer.kirchensteuer / 2) } });
      expect(r.ok && r.erstattung.kirchensteuer).toBeLessThan(10);
    }
    expect(jahresausgleich(eingabe(gleich.map(ohne)))).toMatchObject({ jahressteuer: { kirchensteuer: 0 }, erstattung: { kirchensteuer: 0 } });
  });

  it("fordert nichts nach und nennt den Grund, wenn nichts zu erstatten ist", () => {
    const gleich = monate(12).map((m) => ({ ...m, steuerBrutto: 4000_00, lohnsteuer: 500_00, kirchensteuer: 40_00 }));
    expect(jahresausgleich(eingabe(gleich))).toMatchObject({ ok: true, erstattung: { lohnsteuer: 0, soli: 0, kirchensteuer: 0 } });
  });

  it("lässt Abfindung und Jubiläumszuwendung mit ihrer Steuer außer Ansatz (§ 42b Abs. 2 Satz 2 EStG)", () => {
    const abfindung = {
      bezeichnung: "Abfindung",
      betrag: 5000_00,
      laufend: false,
      steuerpflichtig: true,
      pauschalBesteuert: false,
      svPflichtig: false,
      gesamtbrutto: true,
      lohnart: "abfindung",
      steuern: { lohnsteuer: 1000_00, soli: 0, kirchensteuer: 90_00 },
    };
    const liste = monate(12).map((m) =>
      m.monat === 5
        ? {
            ...m,
            steuerBrutto: m.steuerBrutto + 5000_00,
            lohnsteuer: m.lohnsteuer + 1000_00,
            kirchensteuer: m.kirchensteuer + 90_00,
            bestandteile: [...m.bestandteile, abfindung],
          }
        : m,
    );
    expect(jahresausgleich(eingabe(liste))).toMatchObject({ arbeitslohn: 48_000_00, erstattung: { lohnsteuer: 158_94, kirchensteuer: 14_22 } });
    const praemie = { ...abfindung, lohnart: "praemie" };
    expect(gruende(liste.map((m) => (m.monat === 5 ? { ...m, bestandteile: [...m.bestandteile, praemie] } : m)))).toEqual([
      expect.stringMatching(/andere Einmalzahlung/),
    ]);
  });

  it.each([
    ["Eintritt im Jahr", monate(12), { eintritt: "2026-01-02" }, /ganze Jahr/],
    ["Austritt im Jahr", monate(12), { austritt: "2026-12-30" }, /ganze Jahr/],
    ["Klasse V in einem Monat", mit(12, { steuerklasse: 5 }), {}, /V oder VI/],
    ["Klasse III erst ab Juli", mit(7, { steuerklasse: 3 }), {}, /nur für einen Teil/],
    ["Freibetrag", mit(3, { freibetrag: 100_00 }), {}, /Freibetrag/],
    ["Faktor", mit(1, { steuerklasse: 4, faktor: 950 }), {}, /Faktorverfahren/],
    ["Großbuchstabe U", monate(12), { unterbrechungen: 1 }, /Großbuchstabe U/],
    ["neuer Zusatzbeitrag", mit(7, { kv: { art: "gesetzlich", zusatzbeitrag: 320 } }), {}, /Zusatzbeitrag/],
    ["Zuschlag für Kinderlose erst ab Mai", mit(5, { pflege: { kinderlosenzuschlag: false, kinderUnter25: 0 } }), {}, /Kinderlose/],
    ["zweites Kind im Jahr", mit(4, { pflege: { kinderlosenzuschlag: true, kinderUnter25: 2 } }), {}, /Abschläge/],
    ["fehlender Monat", monate(12).slice(1), {}, /einen Monat fehlt/],
    ["Minijob", mit(1, { art: "minijob" }), {}, /Minijob/],
  ] as const)("schließt aus: %s", (_, liste, mehr, text) => {
    expect(gruende([...liste], mehr)).toEqual([expect.stringMatching(text)]);
  });

  it("Klasse III das ganze Jahr ist erlaubt, ein Kind bleibt ohne Abschlag", () => {
    expect(gruende(mit(1, { steuerklasse: 3 }))).toEqual([]);
    expect(gruende(mit(4, { pflege: { kinderlosenzuschlag: true, kinderUnter25: 1 } }))).toEqual([]);
  });

  it("sagt im Dezember, was dagegen spricht", () => {
    const r = lohnabrechnung({ jahr: 2026, monat: 12, stammdaten: LENA, bundesland: "HB", jahresausgleich: { monate: monate(11), unterbrechungen: 2 } });
    expect(r).toMatchObject({ ok: false, meldung: expect.stringMatching(/Großbuchstabe U.*Nimm ihn für diese Person heraus/) });
  });
});

describe("Großbuchstabe U", () => {
  const woche = [800, 800, 800, 800, 800, 0, 0];
  const zeiten = (...f: [string, string | null][]) => f.map(([von, bis]) => ({ art: "unbezahlt" as const, von, bis }));

  it("zählt ab fünf Arbeitstagen, ohne Wochenende und Feiertag", () => {
    // Montag bis Freitag
    expect(grossbuchstabenU(2026, zeiten(["2026-06-08", "2026-06-12"]), woche, "HB")).toHaveLength(1);
    expect(grossbuchstabenU(2026, zeiten(["2026-06-08", "2026-06-11"]), woche, "HB")).toHaveLength(0);
    // Mit Himmelfahrt am 14.05.2026 sind es nur vier Arbeitstage
    expect(grossbuchstabenU(2026, zeiten(["2026-05-11", "2026-05-15"]), woche, "HB")).toHaveLength(0);
    // Drei Arbeitstage in der Woche
    expect(grossbuchstabenU(2026, zeiten(["2026-06-08", "2026-06-14"]), [800, 0, 800, 0, 800, 0, 0], "HB")).toHaveLength(0);
  });

  it("zählt aufeinander folgende Zeiten einmal, getrennte einzeln und nur die des Jahres", () => {
    const folge = zeiten(["2026-03-02", "2026-03-04"], ["2026-03-05", "2026-03-20"], ["2026-09-01", "2026-09-30"], ["2025-12-01", "2026-01-31"]);
    expect(grossbuchstabenU(2026, folge, woche, "HB")).toEqual([
      { von: "2026-01-01", bis: "2026-01-31" },
      { von: "2026-03-02", bis: "2026-03-20" },
      { von: "2026-09-01", bis: "2026-09-30" },
    ]);
    expect(grossbuchstabenU(2025, folge, woche, "HB")).toEqual([{ von: "2025-12-01", bis: "2025-12-31" }]);
    expect(grossbuchstabenU(2026, zeiten(["2026-11-02", null]), [], "HB", "2026-11-04")).toEqual([]);
  });
});

describe("Steuerklasse VI und Abfindung im Minijob", () => {
  it("rechnet Steuerklasse VI nach dem BMF-Steuerrechner", () => {
    // LZZ 2, RE4 2.000 €, StKl VI, KVZ 2,9, PVZ 1: 342,33 €
    const r = lohnabrechnung({
      jahr: 2026,
      monat: 3,
      stammdaten: { ...LENA, monatsgehalt: 2000_00, steuerklasse: 6, konfession: null, uebergangsbereich: false },
      bundesland: "HB",
    });
    expect(r).toMatchObject({ ok: true, lohnsteuer: 342_33, hinweise: expect.arrayContaining([expect.stringMatching(/Steuerklasse VI/)]) });
  });

  it("versteuert eine Abfindung im Minijob nach den ELStAM, die Pauschsteuer bleibt beim Lohn", () => {
    const mini: LohnStammdaten = { ...LENA, art: "minijob", monatsgehalt: 500_00, konfession: null };
    const jahresstand = { svTage: 0, arbeitslohn: 0, freibetrag: 0, hinzurechnung: 0, beitragspflichtig: { kv: 0, pv: 0, rvAv: 0 }, einmalig: 0 };
    const rechne = (steuerklasse: 1 | 6, betrag: number) => {
      const posten: Lohnposten[] = [{ lohnart: "abfindung", bezeichnung: "Abfindung", betrag, steuer: "abfindung", sv: "frei", wirkung: "geld" }];
      const r = lohnabrechnung({ jahr: 2026, monat: 3, stammdaten: { ...mini, steuerklasse }, bundesland: "HB", posten, jahresstand });
      if (!r.ok) throw new Error(r.meldung);
      return r;
    };
    const r = rechne(6, 5000_00);
    expect(r).toMatchObject({ steuerBrutto: 5000_00, pauschalBrutto: 500_00, svBrutto: 500_00 });
    // LZZ 2, RE4 0, SONSTB und SONSTENT 5.000 €, JRE4 0, StKl VI
    expect(r.lohnsteuer).toBe(700_00);
    expect(r.sv.pauschsteuer).toBe(10_00);
    expect(rechne(1, 20_000_00).lohnsteuer).toBe(1260_00);
    expect(r.bestandteile.at(-1)).toMatchObject({ steuerpflichtig: true, pauschalBesteuert: false, steuern: { lohnsteuer: 700_00 } });
  });

  it("ist mit der Aktivrente nicht erlaubt (§ 42b Abs. 1 Satz 3 Nr. 4, § 3 Nr. 21 EStG)", () => {
    // Geboren am 3.3.1955, volle Rente, 4.500 € bis Juni, danach 3.000 €: einbehalten sind 1.387,98 €, für das Jahr wären es 781 €
    const versicherung = { personengruppe: "119", kv: "ermaessigt", rv: "arbeitgeber", av: "arbeitgeber" } as const;
    const rentnerin: LohnStammdaten = { ...LENA, konfession: null, versicherung };
    const liste = Array.from({ length: 12 }, (_, i): AusgleichMonat => {
      const stammdaten = { ...rentnerin, monatsgehalt: i < 6 ? 4500_00 : 3000_00 };
      const r = lohnabrechnung({ jahr: 2026, monat: i + 1, stammdaten, bundesland: "HB", geburtsdatum: "1955-03-03" });
      if (!r.ok) throw new Error(r.meldung);
      return { ...r, monat: i + 1, stammdaten, zuschuss: 0 };
    });
    expect(liste.reduce((s, m) => s + m.lohnsteuer, 0)).toBe(1387_98);
    expect(gruende(liste, { geburtsdatum: "1955-03-03" })).toEqual(["als Aktivrente steuerfreier Lohn (§ 3 Nr. 21 EStG) (§ 42b Abs. 1 Satz 3 Nr. 4 EStG)"]);
  });
});
