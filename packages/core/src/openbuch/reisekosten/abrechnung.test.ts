import { describe, expect, it } from "vitest";
import { auslandsorte } from "../../auslandspauschalen.ts";
import { euerAusZeilen, euerZuordnung } from "../../journal-euer.ts";
import { datevFormelKonto } from "../../journal-euer-formel.ts";
import { ebilanzPosition } from "../../ebilanz.ts";
import { kontoImKontenrahmen } from "../../kontenrahmen-wechsel.ts";

import { reiseAbrechnen, reiseHinweise, reiseProbleme } from "./abrechnung.ts";
import { reisebuchungen } from "./buchung.ts";
import { type Reise, reisenderErlaubt } from "./reise.ts";
import { fahrzeugPauschale } from "./saetze.ts";
import { uebernachtungPauschale } from "./uebernachtung.ts";
import { kalendertage } from "./verpflegung.ts";

const reise = (rest: Partial<Reise> = {}): Reise => {
  const beginn = rest.beginn ?? "2026-12-30";
  const ende = rest.ende ?? "2027-01-02";
  return {
    ...{ reisender: "mitarbeiter", beginn, beginnZeit: "08:00", ende, endeZeit: "18:00", uebernachtung: beginn !== ende, unterbrechung: 0 },
    tage: kalendertage(beginn, ende).map((datum) => ({ datum, ort: "", mahlzeiten: {}, nacht: datum === ende ? null : "beleg", privat: false })),
    ...{ einsatzortSeit: null, fahrten: [], ausgaben: [] },
    ...rest,
  };
};

describe("Übernachtung", () => {
  it("20 € im Inland, im Ausland nach der Übersicht des BMF", () => {
    expect(uebernachtungPauschale(2026, "")).toBe(2000);
    expect(uebernachtungPauschale(2026, "Österreich")).toBe(11700);
    expect(uebernachtungPauschale(2026, "Schweiz – Genf")).toBe(19700);
    expect(uebernachtungPauschale(2026, "Mikronesien")).toBe(uebernachtungPauschale(2026, "Philippinen"));
    expect(uebernachtungPauschale(2019, "Österreich")).toBeNull();
  });

  it.each([2023, 2024, 2025, 2026, 2027])("kennt %i jeden Ort, für den es eine Verpflegungspauschale gibt", (jahr) => {
    expect(auslandsorte(jahr).length).toBeGreaterThan(200);
    expect(auslandsorte(jahr).filter(({ name }) => uebernachtungPauschale(jahr, name) === null)).toEqual([]);
  });

  it("nur die pauschalen Nächte zählen, eine Nacht im Fahrzeug je Kalendertag", () => {
    const r = reise({ beginn: "2026-05-04", ende: "2026-05-07" });
    const naechte = (arten: readonly Reise["tage"][number]["nacht"][]) =>
      reiseAbrechnen({ ...r, tage: r.tage.map((t, i) => ({ ...t, nacht: arten[i] ?? null })) }).summen.unterkunft;
    expect(naechte(["pauschale", "beleg", "gestellt"])).toBe(2000);
    expect(naechte(["fahrzeug", "fahrzeug", "fahrzeug"])).toBe(4 * 900);
    expect(naechte(["fahrzeug", "beleg", "beleg"])).toBe(2 * 900);
    expect([2019, 2023, 2024].map(fahrzeugPauschale)).toEqual([0, 800, 900]);
  });

  it("die Nacht nach einem privaten Tag bekommt keinen Pauschbetrag", () => {
    const r = reise({ beginn: "2026-05-07", ende: "2026-05-11" });
    // Donnerstag bis Montag, Samstag und Sonntag privat
    const privat = (nacht: "pauschale" | "fahrzeug"): Reise => ({
      ...r,
      tage: r.tage.map((t) => ({ ...t, nacht: t.nacht && nacht, privat: ["2026-05-09", "2026-05-10"].includes(t.datum) })),
    });
    expect(reiseAbrechnen(privat("pauschale")).naechte.map((n) => n.datum)).toEqual(["2026-05-07", "2026-05-08"]);
    // Im Fahrzeug je Kalendertag um eine dienstliche Nacht: Donnerstag und Freitag, nicht der Montag nach der privaten Nacht
    expect(reiseAbrechnen(privat("fahrzeug")).naechte.map((n) => n.datum)).toEqual(["2026-05-07", "2026-05-08"]);
    expect(reiseHinweise(privat("pauschale"), reiseAbrechnen(privat("pauschale"))).join(" ")).toContain("Nacht nach einem privaten Tag");
  });
});

describe("Abrechnung und Buchung", () => {
  const voll = reise({
    fahrten: [
      { datum: "2026-12-30", strecke: "Berlin – Hamburg", km: 289_500, fahrzeug: "pkw" },
      { datum: "2027-01-02", strecke: "Hamburg – Berlin", km: 289_500, fahrzeug: "pkw" },
    ],
    ausgaben: [
      { datum: "2026-12-30", art: "nebenkosten", text: "Parken", betrag: 1250 },
      { datum: "2027-01-01", art: "fahrkarte", text: "Taxi", betrag: 2340 },
    ],
  });

  it("trennt nach Kalenderjahr und bleibt auf jeder Seite gleich", () => {
    const a = reiseAbrechnen(voll);
    expect(a.summen).toEqual({ verpflegung: 1400 + 2800 + 2800 + 1400, kilometer: 2 * 8685, fahrkarte: 2340, unterkunft: 0, nebenkosten: 1250 });
    const [alt, neu, ...rest] = reisebuchungen(voll, a, "SKR04");
    expect(rest).toEqual([]);
    expect([alt!.datum, neu!.datum]).toEqual(["2026-12-31", "2027-01-02"]);
    expect(alt!.gesamt).toBe(4200 + 8685 + 1250);
    expect(alt!.lines.map((l) => [l.account, l.debit, l.credit])).toEqual([
      ["6664", 4200, 0],
      ["6668", 8685, 0],
      ["6650", 1250, 0],
      ["3790", 0, alt!.gesamt],
    ]);
    expect(alt!.gesamt + neu!.gesamt).toBe(a.gesamt);
  });

  it("nimmt je Person ihre Konten", () => {
    const gegen = (reisender: Reise["reisender"], rahmen: "SKR03" | "SKR04") => {
      const r = { ...voll, reisender };
      return reisebuchungen(r, reiseAbrechnen(r), rahmen)[0]!.lines.map((l) => l.account);
    };
    expect(gegen("inhaber", "SKR03")).toEqual(["4674", "4673", "4670", "1890"]);
    expect(gegen("inhaber", "SKR04")).toEqual(["6674", "6673", "6670", "2180"]);
    expect(gegen("gesellschafter", "SKR03")).toEqual(["4664", "4668", "4660", "0730"]);
    expect(gegen("mitarbeiter", "SKR03")).toEqual(["4664", "4668", "4660", "1755"]);
  });

  it.each(["SKR03", "SKR04"] as const)("%s: beim Inhaber zählen die Pauschalen, bei Beschäftigten erst die Auszahlung", (rahmen) => {
    const inhaber = { ...voll, reisender: "inhaber" as const };
    const [eigene] = reisebuchungen(inhaber, reiseAbrechnen(inhaber), rahmen);
    expect(euerAusZeilen(rahmen, eigene!.lines, "pauschale").zeilen).toEqual({
      "pauschale:verpflegung": 4200,
      "pauschale:fahrt": 8685,
      "ausgabe:reisenebenkosten": 1250,
    });
    const [angestellt] = reisebuchungen(voll, reiseAbrechnen(voll), rahmen);
    expect(euerAusZeilen(rahmen, angestellt!.lines).zeilen.personal).toBe(0);
    for (const { account, debit, credit } of angestellt!.lines) {
      expect(euerZuordnung(rahmen, account), account).toBe("personal");
      expect(datevFormelKonto(rahmen, account), account).toBe(true);
      expect(ebilanzPosition(rahmen, account, debit - credit), account).toMatch(/employee/);
      expect(kontoImKontenrahmen(rahmen, rahmen === "SKR03" ? "SKR04" : "SKR03", account), account).not.toBeNull();
    }
  });

  it("bucht nichts, wenn nichts zusammenkommt", () => {
    const kurz = reise({ beginn: "2026-05-05", ende: "2026-05-05", beginnZeit: "09:00", endeZeit: "12:00" });
    expect(reisebuchungen(kurz, reiseAbrechnen(kurz), "SKR03")).toEqual([]);
  });
});

describe("Prüfung", () => {
  it("nennt, was fehlt", () => {
    expect(reiseProbleme(reise())).toEqual([]);
    expect(reiseProbleme(reise({ endeZeit: "" }))[0]).toContain("Uhrzeiten");
    expect(reiseProbleme(reise({ beginn: "2026-05-05", ende: "2026-05-05", endeZeit: "08:00" }))[0]).toContain("nicht nach dem Beginn");
    expect(reiseProbleme(reise({ beginn: "2026-05-05", ende: "2026-05-07", uebernachtung: false }))[0]).toContain("nächsten Tag");
    expect(reiseProbleme(reise({ beginn: "2026-01-01", ende: "2026-08-01" }))[0]).toContain("100 Tage");
    expect(reiseProbleme(reise({ fahrten: [{ datum: "2026-01-01", strecke: "Früher", km: 1000, fahrzeug: "pkw" }] }))[0]).toContain("außerhalb");
  });

  it("nimmt Ausgaben höchstens ein Jahr vor und 60 Tage nach der Reise", () => {
    const am = (datum: string) => reiseProbleme(reise({ ausgaben: [{ datum, art: "fahrkarte", text: "Flug", betrag: 100 }] }));
    expect(am("2025-12-30")).toEqual([]);
    expect(am("2025-12-29")).toEqual(["Eine Ausgabe liegt mehr als ein Jahr vor der Reise."]);
    expect(am("2027-03-03")).toEqual([]);
    expect(am("2027-03-04")[0]).toContain("60 Tage nach");
  });

  it("weist auf Pauschbetrag neben Hotelrechnung und auf zu viel erstattete Verpflegung hin", () => {
    const r = reise();
    const pauschal = { ...r, tage: r.tage.map((t) => ({ ...t, nacht: t.nacht && ("pauschale" as const) })) };
    const a = reiseAbrechnen(pauschal);
    expect(reiseHinweise(pauschal, a).join(" ")).not.toContain("Für eine Nacht");
    expect(reiseHinweise(pauschal, a, true).join(" ")).toContain("Für eine Nacht gilt entweder die Rechnung oder");
    const zuViel = { ...a, tage: a.tage.map((t, i) => (i === 0 ? { ...t, zuViel: 1120 } : t)) };
    expect(reiseHinweise(pauschal, zuViel)[0]).toContain("Für den 30.12.2026 hat die andere Reise 11,20\u00a0€ mehr Verpflegung erstattet");
  });

  it("Übernachtung pauschal nur für Beschäftigte", () => {
    const r = reise();
    const tage = r.tage.map((t) => ({ ...t, nacht: t.nacht && ("pauschale" as const) }));
    expect(reiseProbleme({ ...r, tage })).toEqual([]);
    expect(reiseProbleme({ ...r, tage, reisender: "inhaber" })[0]).toContain("tatsächlichen Kosten");
  });

  it("weist auf das „M“ im Lohnkonto und auf fehlende Stunden hin", () => {
    const r = reise();
    const tage = r.tage.map((t) => ({ ...t, mahlzeiten: { fruehstueck: 0 } }));
    const hinweise = (x: Reise) => reiseHinweise(x, reiseAbrechnen(x)).join(" ");
    expect(hinweise({ ...r, tage })).toContain("„M“");
    expect(hinweise({ ...r, tage, reisender: "inhaber" })).toBe("");
    expect(hinweise(reise({ beginn: "2026-05-05", ende: "2026-05-05", endeZeit: "12:00" }))).toContain("mehr als 8 Stunden");
  });

  it("jede Rechtsform hat ihre Reisenden", () => {
    expect((["inhaber", "gesellschafter", "mitarbeiter"] as const).map((x) => [reisenderErlaubt(x, "gbr"), reisenderErlaubt(x, "ug")])).toEqual([
      [true, false],
      [false, true],
      [true, true],
    ]);
    expect((["partg", "ohg", "kg", "gmbh_co_kg", "eg"] as const).map((r) => reisenderErlaubt("inhaber", r))).toEqual([true, true, true, true, false]);
  });
});
