import { describe, expect, it } from "vitest";
import { type LohnStammdaten, lohnabrechnung } from "../lohnabrechnung/index.ts";
import type { Beschaeftigungsgruppe } from "../lohnabrechnung/gruppen.ts";
import { type LohnRente, versicherungImMonat } from "../openbuch/lohn-versicherung.ts";
import {
  beitragsnachweis,
  einzugsstelle,
  type Feld,
  gerechneteBeitragsgruppen,
  gerechnetePersonengruppe,
  meldungen,
  type SvAbrechnung,
  type SvPerson,
} from "./index.ts";

/** Regelaltersgrenze am 31.7.2027 */
const GEBOREN = "1961-02-01";
const LOHN: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2026-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: null, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

function person(
  jahr: number,
  monat: number,
  gruppe: "" | Beschaeftigungsgruppe = "",
  rente: LohnRente = { art: "altersvollrente", verzichtAb: null },
): SvPerson {
  const versicherung = versicherungImMonat({ art: "beschaeftigt", gruppe, rente, versorgungswerk: null, geburtsdatum: GEBOREN }, jahr, monat);
  const p: SvPerson = {
    ...{ personalnummer: 1, vorname: "Karl", nachname: "Muster", strasse: "Hauptstraße 5", plz: "77815", ort: "Bühl", geburtsdatum: GEBOREN },
    ...{ steuerId: "65929970489", svNummer: "15010261M005", krankenkasse: "Techniker Krankenkasse", krankenkasseBetriebsnummer: "15027365" },
    ...{ personengruppe: "", beitragsgruppen: "", taetigkeitsschluessel: "431143112" },
    lohn: { ...LOHN, ...(versicherung ? { versicherung } : {}) },
  };
  return { ...p, personengruppe: gerechnetePersonengruppe(p)!, beitragsgruppen: gerechneteBeitragsgruppen(p)! };
}

function abrechnung(p: SvPerson, jahr: number, monat: number): SvAbrechnung {
  const r = lohnabrechnung({ jahr, monat, stammdaten: p.lohn, geburtsdatum: p.geburtsdatum, bundesland: "BW" });
  if (!r.ok) throw new Error(r.meldung);
  return { jahr, monat, person: p, svBrutto: r.svBrutto, sv: r.sv };
}
const felder = (m: { abschnitte: { felder: Feld[] }[] }) => m.abschnitte.flatMap((a) => a.felder);

describe("Rente und Ausbildung im SV-Meldeportal", () => {
  it("weist ermäßigte und halbe Beiträge in eigenen Zeilen nach", () => {
    const stelle = einzugsstelle(person(2027, 8))!;
    const junge = { ...person(2027, 8, "", { art: "keine", verzichtAb: null }), personalnummer: 2, vorname: "Erika", geburtsdatum: "1990-01-01" };
    const { versicherung: _, ...ueblich } = junge.lohn;
    const abrechnungen = [
      abrechnung(person(2027, 8), 2027, 8),
      abrechnung({ ...junge, lohn: ueblich, personengruppe: "101", beitragsgruppen: "1111" }, 2027, 8),
    ];
    const bn = beitragsnachweis({ jahr: 2027, monat: 8, einzugsstelle: stelle, abrechnungen, ohneAbrechnung: [], steuernummer: "" });
    const zeile = (schluessel: string) => felder(bn).find((f) => f.schluessel === schluessel)?.wert;
    // 3.000 € × 14,0 %, × 9,3 %, × 1,3 %; daneben volle Beiträge aus 3.000 €
    expect(["3000", "0300", "0020"].map(zeile)).toEqual(["420,00", "279,00", "39,00"]);
    expect(["1000", "0100", "0010"].map(zeile)).toEqual(["438,00", "558,00", "78,00"]);
    expect(felder(bn).at(-1)!.wert.replace(",", "")).toBe(String(abrechnungen.reduce((s, a) => s + a.sv.arbeitnehmer + a.sv.arbeitgeber, 0)));
    expect(bn.hinweise).toEqual([]);
  });

  it("meldet zum Monat nach der Regelaltersgrenze mit 32 ab und mit 12 an", () => {
    const abrechnungen = Array.from({ length: 12 }, (_, i) => abrechnung(person(2027, i + 1), 2027, i + 1));
    const liste = meldungen(
      { employeeId: "x", person: person(2027, 12), personImMonat: (j, m) => person(j, m), abrechnungen, steuernummer: "", zahltage: [] },
      2027,
    );
    const wechsel = liste
      .filter((m) => ["32", "12"].includes(m.grund))
      .map((m) => [m.grund, m.anlass, felder(m).find((f) => f.name === "Beitragsgruppe")?.wert]);
    expect(wechsel).toEqual([
      ["32", "2027-07-31", "3111"],
      ["12", "2027-08-01", "3321"],
    ]);
  });

  it("meldet ein vorgeschriebenes Praktikum im Studium mit 190, 0000 und ohne Entgelt", () => {
    const p = { ...person(2026, 11, "zwischenpraktikum"), geburtsdatum: "2003-04-01" };
    const praktikant = { ...p, lohn: { ...p.lohn, monatsgehalt: 500_00, eintritt: "2026-11-01", austritt: "2026-11-30" } };
    const liste = meldungen({ employeeId: "x", person: praktikant, abrechnungen: [abrechnung(praktikant, 2026, 11)], steuernummer: "", zahltage: [] }, 2026);
    const ab = liste.find((m) => m.art === "abmeldung")!;
    const wert = (name: string) => felder(ab).find((f) => f.name === name)?.wert;
    expect([wert("Personengruppe"), wert("Beitragsgruppe"), wert("Beitragspflichtiges Bruttoarbeitsentgelt in Euro")]).toEqual(["190", "0000", "0"]);
  });
});
