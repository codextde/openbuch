import { reiseAbrechnen } from "@haben/core";
import { describe, expect, it } from "vitest";
import {
  auslageFehler,
  einLand,
  eingabeVon,
  formularVon,
  kopfFehler,
  kopieVon,
  leeresFormular,
  ohneZuzahlung,
  parseKilometer,
  type ReiseFormular,
  reiseVon,
  tageAnpassen,
} from "./zustand.ts";

const leer = (rest: Partial<ReiseFormular> = {}): ReiseFormular =>
  tageAnpassen({
    ...leeresFormular({ rechtsform: "einzelunternehmen", name: "Robin Muster", today: "2026-10-07", personen: [], darf: { buchhaltung: true, lohn: false } }),
    ...{ beginn: "2026-10-05", ende: "2026-10-07", ziel: "Wien", anlass: "Messe" },
    ...rest,
  });

describe("Formular „Reise erfassen“", () => {
  it("hat je Kalendertag einen Reisetag; ein neuer Tag übernimmt das Land des Tages davor", () => {
    const f = leer();
    expect(f.tage.map((t) => [t.datum, t.nacht])).toEqual([
      ["2026-10-05", "beleg"],
      ["2026-10-06", "beleg"],
      ["2026-10-07", null],
    ]);
    const abroad = { ...f, tage: f.tage.map((t) => ({ ...t, ort: "Österreich" })), ende: "2026-10-08" };
    expect(tageAnpassen(abroad).tage.at(-1)).toMatchObject({ datum: "2026-10-08", ort: "Österreich", nacht: null });
    // Kürzer und wieder länger: Der Tag dazwischen behält, was eingetragen war
    expect(tageAnpassen({ ...abroad, ende: "2026-10-05" }).tage).toHaveLength(1);
  });

  it("legt bei verdrehten oder sehr langen Zeiten keine Tage an", () => {
    expect(tageAnpassen({ ...leer(), ende: "2026-01-01" }).tage).toHaveLength(0);
    expect(tageAnpassen({ ...leer(), ende: "2027-10-01" }).tage).toHaveLength(0);
  });

  it("liest Uhrzeiten, Kilometer und Beträge so, wie man sie tippt", () => {
    expect(reiseVon(leer({ beginnZeit: "7:05", endeZeit: "19" })).beginnZeit).toBe("07:05");
    expect([parseKilometer("1.234,56"), parseKilometer("12"), parseKilometer("-3"), parseKilometer("km")]).toEqual([1_234_600, 12_000, 0, 0]);
  });

  it("schickt gestellte Mahlzeiten nur für Beschäftigte mit", () => {
    const mitFruehstueck = (f: ReiseFormular) => ({ ...f, tage: f.tage.map((t) => ({ ...t, mahlzeiten: { fruehstueck: "2,50" } })) });
    expect(reiseVon(mitFruehstueck(leer())).tage[0]!.mahlzeiten).toEqual({});
    expect(reiseVon(mitFruehstueck(leer({ reisender: "mitarbeiter" }))).tage[0]!.mahlzeiten).toEqual({ fruehstueck: 250 });
  });

  it("ist nach dem Speichern dieselbe Reise", () => {
    const f = leer({
      fahrten: [{ key: "a", datum: "2026-10-05", strecke: "Passau – Wien", km: "310,5", fahrzeug: "pkw" }],
      ausgaben: [{ key: "b", datum: "2026-10-06", art: "nebenkosten", text: "Parkhaus", betrag: "24,00" }],
    });
    const eingabe = eingabeVon(f);
    expect(eingabeVon(formularVon(eingabe))).toEqual(eingabe);
  });

  it("verschiebt eine Kopie auf den neuen Beginn und lässt Belege und Fahrtenbuchfahrten zurück", () => {
    const f = leer({
      fahrten: [{ key: "a", datum: "2026-10-05", strecke: "Passau – Wien", km: "310", fahrzeug: "pkw", tripId: crypto.randomUUID() }],
      belege: [{ documentId: crypto.randomUUID(), ausgelegt: true, bezahltAm: null }],
    });
    const kopie = kopieVon(eingabeVon(f), "2026-11-02");
    expect(kopie).toMatchObject({ beginn: "2026-11-02", ende: "2026-11-04", belege: [], ziel: "Wien" });
    expect(kopie.id).not.toBe(f.id);
    expect(kopie.fahrten).toMatchObject([{ datum: "2026-11-02", strecke: "Passau – Wien" }]);
    expect(kopie.fahrten[0]!.tripId).toBeUndefined();
  });

  it("zieht die Pause zwischen zwei Terminen an einem Tag ab", () => {
    const f = (unterbrechung: string, rest: Partial<ReiseFormular> = {}) =>
      leer({ beginn: "2026-10-05", ende: "2026-10-05", beginnZeit: "8:00", endeZeit: "20:00", unterbrechung, ...rest });
    // Zweimal fünf Stunden mit zwei Stunden im Betrieb dazwischen: 10 Stunden, also 14 €
    expect(reiseVon(f("2:00")).unterbrechung).toBe(120);
    expect(reiseAbrechnen(reiseVon(f("2:00"))).gesamt).toBe(14_00);
    expect(reiseAbrechnen(reiseVon(f("4:00"))).gesamt).toBe(0);
    expect(reiseVon(f("2:00", { ende: "2026-10-07" })).unterbrechung).toBe(0);
    const fehler = (text: string, rest = {}) => kopfFehler(f(text, rest), { gbr: false, today: "2026-10-08" }).unterbrechung;
    expect([fehler(""), fehler("1:30"), fehler("viel"), fehler("12:00"), fehler("viel", { ende: "2026-10-07" })]).toEqual([
      ...[null, null, "Trag die Dauer ein, etwa 1:30.", "Die Pause ist so lang wie die Reise.", null],
    ]);
    const eingabe = eingabeVon(f("1:30"));
    expect(formularVon(eingabe).unterbrechung).toBe("1:30");
    expect(eingabeVon(formularVon(eingabe))).toEqual(eingabe);
  });

  it("rechnet nicht mit Ländern und Zuzahlungen weiter, die niemand mehr sieht", () => {
    const [erster, ...rest] = leer().tage;
    const tage = [{ ...erster!, ort: "Österreich", mahlzeiten: { abend: "12,00" } }, ...rest.map((t) => ({ ...t, ort: "Schweiz – Genf" }))];
    expect(einLand(tage, "Österreich").map((t) => t.ort)).toEqual(["Österreich", "Österreich", "Österreich"]);
    expect(ohneZuzahlung(tage)[0]!.mahlzeiten).toEqual({ abend: "" });
  });

  it("fragt bei Auslagen des Inhabers nach dem Tag der Zahlung", () => {
    const fehler = (bezahltAm: string | null) => auslageFehler({ documentId: "", ausgelegt: true, bezahltAm }, "2026-09-01", "2026-10-07").bezahltAm;
    expect([fehler("2026-09-01"), fehler(null), fehler("2026-08-31"), fehler("2026-10-08")]).toEqual([
      null,
      null,
      "Liegt vor der Rechnung.",
      "Liegt in der Zukunft.",
    ]);
  });

  it("nennt, was fehlt", () => {
    const fehler = kopfFehler(leer({ ziel: " ", beginn: "2026-10-07", endeZeit: "7:00", name: "" }), { gbr: false, today: "2026-10-06" });
    expect(Object.entries(fehler).flatMap(([feld, text]) => (text ? [feld] : []))).toEqual(["person", "ziel", "ende", "zukunft"]);
  });
});
