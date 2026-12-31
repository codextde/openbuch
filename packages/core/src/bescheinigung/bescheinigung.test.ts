import { describe, expect, it } from "vitest";
import type { Abwesenheit } from "../abwesenheit/index.ts";
import type { SvPerson } from "../sv-meldeportal/typen.ts";
import { fruehereKrankheiten, gemeinsameAbschnitte } from "./abfragen.ts";
import { type Eau, eauAbfrageAb, eauStand } from "./eau.ts";
import { arbeitsbescheinigung, monateFuerArbeitsbescheinigung, verdienstbescheinigung, type VerdienstMonat } from "./verdienst.ts";

const person = {
  personalnummer: 1,
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  svNummer: "15120490B001",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "714022211",
  lohn: { art: "beschaeftigt", eintritt: "2024-03-01", austritt: "2026-09-30", steuerklasse: 1, kinderfreibetraege: 0 },
} as unknown as SvPerson;
const betrieb = {
  name: "Nordlicht Software GmbH",
  strasse: "Hafenallee 3",
  plz: "28217",
  ort: "Bremen",
  betriebsnummer: "12345678",
  ansprechpartner: "",
  telefon: "",
};
const monat = (jahr: number, m: number, extra: Partial<VerdienstMonat> = {}): VerdienstMonat => ({
  jahr,
  monat: m,
  laufend: 3500_00,
  einmalig: 0,
  beitragspflichtig: 3500_00,
  netto: 2250_00,
  stunden: 160_00,
  svTage: 30,
  steuerklasse: 1,
  ...extra,
});
const wert = (abschnitte: { felder: { name: string; wert: string }[] }[], name: string) =>
  abschnitte.flatMap((a) => a.felder).find((f) => f.name === name)?.wert;

describe("Abfrage der Krankmeldung", () => {
  it("plant sie zwei Tage nach dem Tag, an dem das Attest vorliegen muss", () => {
    // Attest ab dem vierten Tag: fünf Tage nach dem Beginn, wie es auch andere Programme rechnen
    expect(eauAbfrageAb({ von: "2026-03-02", bis: null, bescheinigungAb: null }, 4)).toBe("2026-03-07");
    expect(eauAbfrageAb({ von: "2026-03-02", bis: null, bescheinigungAb: null }, 1)).toBe("2026-03-04");
    expect(eauAbfrageAb({ von: "2026-03-02", bis: null, bescheinigungAb: "2026-03-03" }, 4)).toBe("2026-03-05");
    // Drei Tage ohne Attest reichen nach § 5 Abs. 1 EFZG
    expect(eauAbfrageAb({ von: "2026-03-02", bis: "2026-03-04", bescheinigungAb: null }, 4)).toBeNull();
    expect(eauAbfrageAb({ von: "2026-03-02", bis: "2026-03-05", bescheinigungAb: null }, 4)).toBe("2026-03-07");
  });

  it("kennt den Stand vom geplanten Tag bis zur Antwort und darüber hinaus", () => {
    const k = { von: "2026-03-02", bis: null, bescheinigungAb: null };
    const da = (von: string, bis: string, am = bis): Eau => ({ antwort: "da", am, von, bis });
    expect(eauStand(k, [], 4, "2026-03-05")).toEqual({ stand: "geplant", ab: "2026-03-07" });
    expect(eauStand(k, [], 4, "2026-03-07")).toEqual({ stand: "faellig", ab: "2026-03-07" });
    expect(eauStand(k, [{ antwort: "zwischenbescheid", am: "2026-03-09", von: null, bis: null }], 4, "2026-03-10")).toEqual({
      stand: "zwischenbescheid",
      bis: "2026-03-23",
    });
    expect(eauStand(k, [da("2026-03-05", "2026-03-13")], 4, "2026-03-13")).toMatchObject({ stand: "da", unterschiede: [], offenAb: null });
    // Weiter krank über das Attest hinaus: Die Folgebescheinigung fehlt
    expect(eauStand(k, [da("2026-03-05", "2026-03-13")], 4, "2026-03-16")).toMatchObject({ offenAb: "2026-03-14", naechsteAbfrage: "2026-03-16" });
    expect(eauStand(k, [da("2026-03-05", "2026-03-13"), da("2026-03-16", "2026-03-20")], 4, "2026-03-18")).toMatchObject({ offenAb: null });
  });

  it("nennt, worin sich die Meldung unterscheidet", () => {
    const k = { von: "2026-03-02", bis: "2026-03-10", bescheinigungAb: null };
    const stand = (von: string, bis: string) => eauStand(k, [{ antwort: "da", am: "2026-03-11", von, bis }], 4, "2026-03-20");
    expect(stand("2026-03-06", "2026-03-10")).toMatchObject({ unterschiede: ["beginn"] });
    expect(stand("2026-02-27", "2026-03-12")).toMatchObject({ unterschiede: ["frueher", "laenger"] });
    expect(stand("2026-03-05", "2026-03-06")).toMatchObject({ unterschiede: [], offenAb: "2026-03-07" });
  });

  it("schickt Minijobs zur eigenen Krankenkasse, nicht zur Minijob-Zentrale", () => {
    const mini = { ...person, krankenkasse: "Minijob-Zentrale", lohn: { ...person.lohn, art: "minijob" } } as SvPerson;
    expect(wert(gemeinsameAbschnitte(mini, betrieb), "Krankenkasse")).toBe("");
    const angaben = { geschlecht: "", geburtsname: "", geburtsort: "", geburtsland: "", staatsangehoerigkeit: "" };
    const mitKasse = { ...mini, angaben: { ...angaben, eigeneKasse: "BARMER", eigeneKasseBetriebsnummer: "42938966" } };
    expect(wert(gemeinsameAbschnitte(mitKasse, betrieb), "Krankenkasse")).toBe("BARMER");
    expect(wert(gemeinsameAbschnitte(mitKasse, betrieb), "Betriebsnummer der Krankenkasse")).toBe("42938966");
    expect(wert(gemeinsameAbschnitte(person, betrieb), "Krankenkasse")).toBe("Techniker Krankenkasse");
  });
});

describe("Frühere Krankheiten", () => {
  const krank = (id: string, von: string, bis: string | null, folgtAuf: string | null = null) =>
    ({ id, art: "krank", von, bis, folgtAuf }) as unknown as Abwesenheit;
  it("sucht zwölf Monate zurück und erkennt dieselbe Krankheit auch über mehrere Schritte", () => {
    const alle = [
      krank("alt", "2025-01-06", "2025-01-10"),
      krank("a", "2025-10-06", "2025-10-15"),
      krank("b", "2025-12-01", "2025-12-05", "a"),
      krank("c", "2026-01-12", "2026-01-13"),
      krank("d", "2026-03-02", null, "b"),
    ];
    expect(fruehereKrankheiten(alle[4]!, alle, "2026-03-10").map((f) => [f.id, f.tage, f.dieselbe])).toEqual([
      ["a", 10, true],
      ["b", 5, true],
      ["c", 2, false],
    ]);
  });
});

describe("Bescheinigungen über den Verdienst", () => {
  const eingabe = { person, von: "2026-06-08", bis: null, wochenstunden: 40_00, stundenlohn: null } as const;
  it("nimmt für Krankengeld die drei Monate davor und die Einmalzahlungen eines Jahres", () => {
    const monate = [monat(2026, 5), monat(2026, 4), monat(2026, 3), monat(2025, 11, { einmalig: 2000_00 }), monat(2025, 5, { einmalig: 999_00 })];
    const mehr = Array.from({ length: 8 }, (_, i) => monat(2026, 2 - i > 0 ? 2 - i : 1));
    const b = verdienstbescheinigung({ ...eingabe, anlass: "krank", lohnBis: "2026-07-19", monate: [...monate.slice(0, 4), ...mehr, monate[4]!] });
    expect(b.map((a) => a.titel).slice(-3)).toEqual(["Mai 2026", "April 2026", "März 2026"]);
    expect(wert(b, "Lohn fortgezahlt bis")).toBe("19.07.2026");
    expect(wert(b, "Einmalzahlungen der letzten zwölf Monate")).toBe("2000,00");
    expect(wert(b, "Netto")).toBe("2250,00");
  });

  it("warnt beim Netto eines Monats mit Einmalzahlung", () => {
    const b = verdienstbescheinigung({ ...eingabe, anlass: "mutterschutz", lohnBis: null, monate: [monat(2026, 5, { einmalig: 500_00 })] });
    expect(b.at(-1)!.felder.find((f) => f.name === "Netto")!.hinweis).toContain("ohne die Einmalzahlung");
  });

  it("nimmt für die Arbeitsbescheinigung ein Jahr, mit weniger als 150 Tagen Lohn zwei", () => {
    const viele = Array.from({ length: 30 }, (_, i) => monat(2026 - Math.floor(i / 12), 12 - (i % 12)));
    expect(monateFuerArbeitsbescheinigung(viele)).toHaveLength(12);
    expect(monateFuerArbeitsbescheinigung(viele.map((m, i) => (i < 9 ? { ...m, svTage: 0 } : m)))).toHaveLength(24);
    const b = arbeitsbescheinigung({
      person,
      betrieb,
      ende: "2026-09-30",
      wochenstunden: 40_00,
      ohneLohn: [{ grund: "Elternzeit", von: "2026-01-01", bis: "2026-02-28" }],
      urlaubsabgeltung: 480_00,
    });
    expect(wert(b, "Ende")).toBe("30.09.2026");
    expect(wert(b, "Elternzeit")).toBe("01.01.2026 bis 28.02.2026");
    expect(wert(b, "Urlaubsabgeltung")).toBe("480,00");
    expect(wert(b, "Krankenkasse")).toBeUndefined();
  });
});
