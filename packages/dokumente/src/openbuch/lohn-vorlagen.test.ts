import { describe, expect, it } from "vitest";
import { blattDaten } from "./blatt.ts";
import { LOHN_VORLAGEN, type LohnVorlage, type VorlagePerson } from "./lohn-vorlagen.ts";

const firma = { name: "Nordlicht Software GmbH", strasse: "Hafenallee 3", plz: "28217", ort: "Bremen" };
const lena: VorlagePerson = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  geburtsname: "",
  geburtsort: "",
  staatsangehoerigkeit: "deutsch",
  steuerId: "47291830467",
  svNummer: "",
  krankenkasse: "Techniker Krankenkasse",
  iban: "DE89370400440532013000",
  eintritt: "2026-08-01",
  minijob: false,
  monatsgehalt: 3500_00,
  stundenlohn: null,
  wochenstunden: 40_00,
  arbeitstage: 5,
  urlaubstage: 300,
};
const betrieb = { attestAbTag: 4, ansprechpartner: "Mia Muster", telefon: "0421 123456", steuernummer: "60 145 12345", finanzamt: "Finanzamt Bremen" };
const texte = (art: LohnVorlage, person: VorlagePerson | null, attestAbTag = 4) =>
  JSON.stringify(blattDaten(LOHN_VORLAGEN[art].blatt({ firma, betrieb: { ...betrieb, attestAbTag }, person, heute: "2026-07-01" })));

describe("Vorlagen zur Einstellung", () => {
  it("lässt ohne Person alles leer, was sie ausfüllt", () => {
    for (const art of Object.keys(LOHN_VORLAGEN) as LohnVorlage[]) {
      const text = texte(art, null);
      expect(text).toContain("Nordlicht Software GmbH");
      expect(text).not.toMatch(/undefined|null|NaN/);
    }
  });

  it("füllt mit einer Person ein, was OpenBuch weiß", () => {
    const vertrag = texte("arbeitsvertrag", lena);
    expect(vertrag).toContain("beginnt am 01.08.2026");
    expect(vertrag).toContain("40,00 Stunden in der Woche, verteilt auf 5 Tage");
    expect(vertrag).toMatch(/3\.500,00\s€ brutto im Monat/);
    expect(vertrag).toContain("30 Arbeitstage");
    expect(texte("personalbogen", lena)).toContain("47291830467");
    expect(texte("arbeitsvertrag", { ...lena, stundenlohn: 18_00 })).toMatch(/18,00\s€ brutto je Stunde/);
  });

  it("sagt im Merkblatt, wen man anruft und ab wann das Attest nötig ist", () => {
    expect(texte("krankmelden", null)).toContain("Mia Muster, 0421 123456");
    expect(texte("krankmelden", null)).toContain("länger als drei Kalendertage");
    expect(texte("krankmelden", null, 1)).toContain("ab dem ersten Tag ein Attest");
  });

  it("fragt im Minijob nach weiteren Beschäftigungen und der Rentenversicherung", () => {
    const [mini, normal] = [texte("personalbogen-minijob", null), texte("personalbogen", null)];
    expect(mini).toContain("Kurzfristige Beschäftigungen in diesem Jahr");
    expect(mini).toContain("Befreiung beantragt");
    expect(normal).not.toContain("Befreiung beantragt");
  });

  it("vereinbart Kurzarbeit mit der Arbeitszeit der Person und bittet das Finanzamt um das Arbeitgebersignal", () => {
    expect(texte("kurzarbeit", lena)).toContain("sinkt von 40,00 auf");
    expect(texte("kurzarbeit", lena)).toContain("Lena Beispiel, Lindenweg 1");
    const brief = texte("arbeitgebersignal", null);
    expect(brief).toContain("Finanzamt Bremen");
    expect(brief).toContain("60 145 12345");
    expect(brief).toContain("§ 39e Abs. 4 EStG");
  });
});
