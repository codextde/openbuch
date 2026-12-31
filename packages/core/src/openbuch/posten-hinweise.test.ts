import { describe, expect, it } from "vitest";
import { postenAbgleich, postenAuffaellig, postenRechtshinweise, postenZumStichtag } from "./posten-hinweise.ts";

const kaution = { art: "kautionErhalten", bezeichnung: "Kaution Lager", beginn: "2026-01-10", ende: "2026-06-30", bestand: 900_00 } as const;

describe("Auffällige Posten", () => {
  it("nach dem vereinbarten Ende noch offen", () => {
    expect(postenAuffaellig(kaution, "2026-06-30")).toBeNull();
    expect(postenAuffaellig(kaution, "2026-07-01")).toBe("Sollte seit dem 30.06.2026 ausgeglichen sein");
    expect(postenAuffaellig({ ...kaution, bestand: 0 }, "2026-07-01")).toBeNull();
  });
  it("mehr zurückgezahlt als offen", () => {
    expect(postenAuffaellig({ ...kaution, bestand: -50_00 }, "2026-02-01")).toBe("50,00\u00a0€ mehr zurückgezahlt als offen war");
  });
  it("durchlaufend länger als drei Monate", () => {
    const p = { art: "durchlaufend", bezeichnung: "Gerichtskosten", beginn: "2026-01-31", ende: null, bestand: -120_00 } as const;
    expect(postenAuffaellig(p, "2026-04-30")).toBeNull();
    expect(postenAuffaellig(p, "2026-05-01")).toBe("Läuft seit dem 31.01.2026 durch, ohne ausgeglichen zu sein");
  });
  it("zum Stichtag als Satz mit Namen", () => {
    expect(postenZumStichtag([kaution, { ...kaution, ende: null }], "2026-12-31")).toEqual(["Kaution Lager: Sollte seit dem 30.06.2026 ausgeglichen sein."]);
  });
});

describe("Abgleich mit der Bilanz", () => {
  const darlehen = { art: "gesellschafterdarlehen", laufzeit: "bis5", bestand: 5000_00 } as const;
  it("still, wenn beides gleich ist", () => {
    expect(postenAbgleich([darlehen], new Map([["3514", -5000_00]]), "SKR04", "2026-12-31")).toEqual([]);
  });
  it("nennt Konto und beide Beträge", () => {
    expect(postenAbgleich([darlehen], new Map(), "SKR04", "2026-12-31")).toEqual([
      "Konto 3514: Die sonstigen Posten ergeben am 31.12.2026 5.000,00\u00a0€ Haben, in der Bilanz stehen 0,00\u00a0€ Soll. Meist fehlt der Bestand in der Eröffnung.",
    ]);
  });
  it("Kautionen aus Rechnungen und Anzahlungen aus Belegen stehen ohne Posten auf dem Konto", () => {
    expect(postenAbgleich([{ art: "kautionErhalten", laufzeit: "ohne", bestand: 100 }], new Map([["3550", -900_00]]), "SKR04", "2026-12-31")).toEqual([]);
  });
});

it("Rechtliches zum Gesellschafterdarlehen nennt Zinsschranke und Kapitalertragsteuer", () => {
  const text = postenRechtshinweise("gesellschafterdarlehen").join(" ");
  expect(text).toContain("§ 8a KStG");
  expect(text).toContain("§ 43 Abs. 1 Satz 1 Nr. 3 EStG");
  expect(postenRechtshinweise("kautionErhalten")).toEqual([]);
});
