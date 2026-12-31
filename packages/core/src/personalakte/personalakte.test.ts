import { describe, expect, it } from "vitest";
import { AKTE_ARTEN, AKTE_KATEGORIEN, akteDateiname } from "./arten.ts";
import { aufbewahrung, laengsteAufbewahrung } from "./aufbewahrung.ts";
import { type AktePerson, unterlagenBedarf } from "./checkliste.ts";

describe("Dateinamen", () => {
  const person = { personalnummer: 1, vorname: "Lena Marie", nachname: "O'Beispiel-Müller", endung: "pdf" };
  it("folgen dem Muster für die Betriebsprüfung", () => {
    expect(akteDateiname({ ...person, art: "arbeitsvertrag", zeit: "2026-09-15" })).toBe("Arb-Vertrag-1-O-Beispiel-Mueller_Lena-Marie-09-2026.pdf");
    expect(akteDateiname({ ...person, art: "lohnkonto", zeit: "2026" })).toBe("Lohnkonto-1-O-Beispiel-Mueller_Lena-Marie-2026.pdf");
  });
  it("haben je Art ein eigenes Kürzel ohne Zeichen, die ein Dateisystem ablehnt", () => {
    const kuerzel = Object.values(AKTE_ARTEN).map((a) => a.kurz);
    expect(new Set(kuerzel).size).toBe(kuerzel.length);
    expect(kuerzel.filter((k) => !/^[A-Za-z0-9-]+$/.test(k))).toEqual([]);
    expect(Object.keys(AKTE_KATEGORIEN)).toHaveLength(7);
  });
});

describe("Aufbewahrung", () => {
  const pruefung = { am: "2030-05-20", geprueftBis: "2029-12" };
  it("richtet sich bei Entgeltunterlagen nach der letzten Betriebsprüfung, mindestens sechs Jahre", () => {
    const maerz = { art: "entgeltabrechnung", zeit: "2026-03", austritt: null } as const;
    expect(aufbewahrung(maerz, null)).toMatchObject({ bis: null });
    expect(aufbewahrung(maerz, pruefung)).toMatchObject({ bis: "2032-12-31" });
    // Erst lange danach geprüft: Es gilt das Jahr nach der Prüfung
    expect(aufbewahrung({ ...maerz, zeit: "2022-03" }, pruefung)).toMatchObject({ bis: "2031-12-31" });
    expect(aufbewahrung({ ...maerz, zeit: "2030-01" }, pruefung).bis).toBeNull();
    const vertrag = { art: "arbeitsvertrag", zeit: "2026-01-01" } as const;
    expect(aufbewahrung({ ...vertrag, austritt: null }, pruefung)).toEqual({ bis: null, grund: "Die Beschäftigung läuft noch." });
    expect(aufbewahrung({ ...vertrag, austritt: "2027-06-30" }, pruefung)).toMatchObject({ bis: "2033-12-31" });
  });
  it("endet bei anderem nach festen Jahren", () => {
    expect(aufbewahrung({ art: "krankmeldung", zeit: "2026-02-10", austritt: null }, null).bis).toBe("2030-12-31");
    expect(aufbewahrung({ art: "abmahnung", zeit: "2026-02-10", austritt: null }, null).bis).toBe("2029-12-31");
    expect(aufbewahrung({ art: "zeugnis", zeit: "2026-02-10", austritt: "2026-02-28" }, null).bis).toBe("2029-12-31");
    expect(aufbewahrung({ art: "bewerbung", zeit: "2026-02-10", austritt: null }, null).bis).toBeNull();
  });
  it("behält die längere Frist aus der Art und Zeit von vorher", () => {
    const vertrag = { art: "arbeitsvertrag", zeit: "2021-12-10" } as const;
    const abmahnung = { art: "abmahnung", zeit: "2021-12-10", austritt: "2027-06-30" } as const;
    expect(laengsteAufbewahrung({ ...abmahnung, fruehere: [] }, pruefung).bis).toBe("2024-12-31");
    expect(laengsteAufbewahrung({ ...abmahnung, fruehere: [vertrag] }, pruefung)).toEqual({
      bis: "2033-12-31",
      grund: "Lag vorher als „Arbeitsvertrag“ in der Akte. Sechs Jahre wie das Lohnkonto (§ 41 Abs. 1 Satz 9 EStG).",
    });
    // Offen ist länger als jedes Datum, und eine kürzere von vorher ändert nichts
    expect(laengsteAufbewahrung({ ...abmahnung, austritt: null, fruehere: [abmahnung, vertrag] }, pruefung).bis).toBeNull();
    expect(laengsteAufbewahrung({ ...vertrag, austritt: "2027-06-30", fruehere: [abmahnung] }, pruefung).grund).not.toContain("vorher");
  });
});

describe("Checkliste", () => {
  const person: AktePerson = {
    art: "beschaeftigt",
    personengruppe: "101",
    rvBefreit: false,
    elternteil: false,
    kinderDigital: false,
    privatVersichert: false,
    staatsangehoerigkeit: "deutsch",
    sofortmeldung: false,
    statusfeststellung: "",
  };
  const arten = (teil: Partial<AktePerson>) => unterlagenBedarf({ ...person, ...teil }).map((b) => b.art);
  it("nennt, was nach Beschäftigung und Angaben nötig ist", () => {
    expect(arten({})).toEqual(["arbeitsvertrag", "personalbogen"]);
    expect(arten({ art: "minijob", personengruppe: "109", rvBefreit: true })).toEqual(["arbeitsvertrag", "personalbogen", "weitere_jobs", "rv_befreiung"]);
    expect(arten({ elternteil: true, privatVersichert: true })).toEqual(["arbeitsvertrag", "personalbogen", "elternschaft", "pkv"]);
    expect(arten({ elternteil: true, kinderDigital: true })).not.toContain("elternschaft");
    expect(arten({ art: "ggf" })).toEqual(["arbeitsvertrag", "statusfeststellung"]);
    for (const personengruppe of ["106", "190"]) expect(arten({ personengruppe })).toContain("studium");
  });
  it("fragt den Aufenthaltstitel nur außerhalb des EWR", () => {
    expect(arten({ staatsangehoerigkeit: "Ukraine" })).toContain("aufenthalt");
    for (const land of ["", "Polen", "österreichisch", "Schweiz", "DE"]) expect(arten({ staatsangehoerigkeit: land })).not.toContain("aufenthalt");
  });
});
