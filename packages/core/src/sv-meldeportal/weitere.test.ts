import { describe, expect, it } from "vitest";
import { type LohnStammdaten, lohnabrechnung } from "../lohnabrechnung/index.ts";
import { lohnposten } from "../lohnarten.ts";
import { LOHNARTEN } from "../lohnarten.ts";
import {
  type DeuevMeldung,
  endeErsterVollerMonat,
  type LohnEnde,
  meldungen,
  type SvAbrechnung,
  type SvAnlass,
  type SvPerson,
  uvTeile,
  weitereMeldungen,
} from "./index.ts";

/*
 * Meldungen aus Unterbrechungen, Elternzeit, Freistellung, Einmalzahlung und Unfallversicherung. Zeiträume und Fristen nach
 * DEÜV §§ 8 bis 12 und dem gemeinsamen Rundschreiben „Meldeverfahren zur Sozialversicherung“ (26.06.2024).
 */

const LOHN: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
  eintritt: "2025-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

const PERSON: SvPerson = {
  personalnummer: 1,
  vorname: "Erika",
  nachname: "Muster",
  strasse: "Hauptstraße 5",
  plz: "77815",
  ort: "Bühl",
  geburtsdatum: "1990-03-15",
  steuerId: "65929970489",
  svNummer: "15150390M005",
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "431143112",
  lohn: LOHN,
};

function abrechnung(person: SvPerson, monat: number): SvAbrechnung {
  const r = lohnabrechnung({ jahr: 2026, monat, stammdaten: person.lohn, bundesland: "BW" });
  if (!r.ok) throw new Error(r.meldung);
  return { jahr: 2026, monat, person, svBrutto: r.svBrutto, sv: r.sv };
}

const anlass = (art: SvAnlass["art"], von: string, bis: string | null, angaben: SvAnlass["angaben"] = {}): SvAnlass => ({ id: von, art, von, bis, angaben });

const UV = {
  betriebsnummer: "15250094",
  unternehmensnummer: "123456789012345",
  tarifstellen: [{ id: "t1", nummer: "900", name: "", abJahr: 2024, bisJahr: null }],
  hoechstbetrag: (): number | null => 40_000_00,
};

function eingabe(monate: number[], anlaesse: SvAnlass[], lohn: Partial<LohnStammdaten> = {}, gemeldet: string[] = []) {
  const person = { ...PERSON, lohn: { ...LOHN, ...lohn } };
  return {
    employeeId: "e1",
    person,
    abrechnungen: monate.map((m) => abrechnung(person, m)),
    zahltage: [],
    steuernummer: "",
    sofortmeldung: false,
    ruht: (jahr: number, monat: number) => jahr === 2026 && !monate.includes(monat),
    anlaesse,
    gemeldet: (g: string) => gemeldet.includes(g),
    uv: UV,
    uvZuordnungen: [],
    stunden: () => null,
    stundenJahr: () => 1_900_00,
  };
}
const feld = (m: DeuevMeldung, name: string) => m.abschnitte.flatMap((a) => a.felder).find((f) => f.name === name)?.wert;
const zeitraum = (m: DeuevMeldung) => [feld(m, "Beschäftigungszeit von"), feld(m, "Beschäftigungszeit bis")];
const mitGrund = (liste: DeuevMeldung[], grund: string) => liste.filter((m) => m.grund === grund);
const alle = (e: Parameters<typeof weitereMeldungen>[0], jahr = 2026) => [...meldungen(e, jahr), ...weitereMeldungen(e, jahr)];

describe("Unterbrechungsmeldung (§ 9 DEÜV)", () => {
  it("meldet Mutterschaftsgeld und Elternzeit zusammen einmal, mit dem Entgelt bis zum letzten bezahlten Tag, und danach keine Jahresmeldung", () => {
    const e = eingabe([1], [anlass("leistung", "2026-01-27", "2026-03-09"), anlass("elternzeit", "2026-03-10", null)]);
    const liste = alle(e);
    const [u, ...mehr] = liste.filter((m) => m.art === "unterbrechung");
    expect(mehr).toEqual([]);
    // Erster voller Kalendermonat ist der Februar, Frist zwei Wochen danach
    expect(u).toMatchObject({ grund: "51", anlass: "2026-01-27", frist: "2026-03-14" });
    expect(zeitraum(u!)).toEqual(["01.01.2026", "26.01.2026"]);
    expect(feld(u!, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("4000");
    expect(mitGrund(liste, "50").map((m) => m.anlass)).toEqual(["2025-12-31"]);
    expect(mitGrund(liste, "17").map((m) => m.anlass)).toEqual(["2026-03-10"]);
  });

  it("beginnt die Jahresmeldung nach dem Ende der Unterbrechung", () => {
    const e = eingabe([1, 2, 3, 7, 8, 9, 10, 11, 12], [anlass("leistung", "2026-04-01", "2026-06-30")]);
    const jahr = mitGrund(alle(e), "50").at(-1)!;
    expect(zeitraum(jahr)).toEqual(["01.07.2026", "31.12.2026"]);
    expect(feld(jahr, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("24000");
  });

  it("meldet nichts, solange kein voller Kalendermonat fehlt", () => {
    expect(endeErsterVollerMonat("2026-04-02")).toBe("2026-05-31");
    const e = eingabe([1, 2, 3, 4, 5], [anlass("leistung", "2026-04-02", "2026-05-30")]);
    expect(alle(e).filter((m) => m.art === "unterbrechung")).toEqual([]);
  });

  it("rät keinen Zeitraum, wenn die Beschäftigung in der Unterbrechung endet", () => {
    const e = eingabe([1], [anlass("elternzeit", "2026-02-01", null)], { austritt: "2026-08-31" });
    const ab = mitGrund(alle(e), "30")[0]!;
    expect(ab.vollstaendig).toBe(false);
    expect(ab.hinweise.join()).toContain("frag die Krankenkasse");
    // Zusätzlich zur Abmeldung endet auch die Elternzeit
    expect(mitGrund(alle(e), "37").map((m) => [m.anlass, feld(m, "Beginn"), feld(m, "Ende")])).toEqual([["2026-08-31", "01.02.2026", "31.08.2026"]]);
  });
});

describe("Elternzeit (§ 12 Abs. 6 DEÜV)", () => {
  const kurz = [anlass("elternzeit", "2026-05-10", "2026-06-20")];
  it("unter einem vollen Kalendermonat nur bei freiwillig Versicherten, nie bei privat Versicherten und Minijobs", () => {
    const art = (lohn: Partial<LohnStammdaten>, a = kurz) => weitereMeldungen(eingabe([], a, lohn), 2026).filter((m) => m.art === "elternzeit").length;
    expect(art({})).toBe(0);
    expect(art({ kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: true } })).toBe(2);
    const lang = [anlass("elternzeit", "2026-05-10", "2026-09-20")];
    expect(art({}, lang)).toBe(2);
    expect(art({ kv: { art: "privat", basisbeitrag: 0, arbeitgeberzuschuss: 0 } }, lang)).toBe(0);
    expect(art({ art: "minijob", monatsgehalt: 500_00 }, lang)).toBe(0);
  });
});

describe("Unbezahlt frei und Wechsel des Programms", () => {
  it("meldet nach einem Monat mit 34 ab und bei der Rückkehr mit 13 an", () => {
    const e = eingabe([1, 2, 3, 9, 10, 11, 12], [anlass("unbezahlt", "2026-03-15", "2026-08-31")]);
    const liste = alle(e);
    expect(mitGrund(liste, "34").map(zeitraum)).toEqual([["01.01.2026", "14.04.2026"]]);
    expect(mitGrund(liste, "13").map((m) => m.anlass)).toEqual(["2026-09-01"]);
    expect(zeitraum(mitGrund(liste, "50").at(-1)!)).toEqual(["01.09.2026", "31.12.2026"]);
  });

  it("lässt eine kürzere Freistellung in der Jahresmeldung", () => {
    const e = eingabe([1, 2, 3, 4], [anlass("unbezahlt", "2026-03-15", "2026-04-14")]);
    expect(mitGrund(alle(e), "34")).toEqual([]);
  });

  it("meldet beim Wechsel des Programms ab (36) und wieder an (13)", () => {
    const liste = alle(eingabe([1, 2, 3, 4, 5, 6], [anlass("systemwechsel", "2026-07-01", null)]));
    expect(mitGrund(liste, "36").map(zeitraum)).toEqual([["01.01.2026", "30.06.2026"]]);
    expect(mitGrund(liste, "13").map((m) => m.anlass)).toEqual(["2026-07-01"]);
  });
});

describe("Insolvenz (§ 8a DEÜV, Meldegründe 33, 70, 71 und 72)", () => {
  const halbjahr = [1, 2, 3, 4, 5, 6];
  const ganz = [...halbjahr, 7, 8, 9, 10, 11, 12];
  const frei = (von: string) => anlass("insolvenz", von, null, { freigestellt: true });

  it("meldet Weiterbeschäftigte zum Tag davor ab und neu an", () => {
    const liste = alle(eingabe(ganz, [anlass("insolvenz", "2026-07-01", null)]));
    expect(mitGrund(liste, "33").map(zeitraum)).toEqual([["01.01.2026", "30.06.2026"]]);
    expect(mitGrund(liste, "13").map((m) => m.anlass)).toEqual(["2026-07-01"]);
    expect(
      mitGrund(liste, "50")
        .filter((m) => m.anlass === "2026-12-31")
        .map(zeitraum),
    ).toEqual([["01.07.2026", "31.12.2026"]]);
  });

  it("meldet Freigestellte mit 71 ab und am rechtlichen Ende mit 72, ohne neue Anmeldung", () => {
    const liste = alle(eingabe([...halbjahr, 7, 8, 9], [frei("2026-07-01")], { austritt: "2026-09-30" }));
    expect(mitGrund(liste, "71").map(zeitraum)).toEqual([["01.01.2026", "30.06.2026"]]);
    expect(mitGrund(liste, "71")[0]!.frist).toBe("2026-08-11");
    expect(mitGrund(liste, "72").map(zeitraum)).toEqual([["01.07.2026", "30.09.2026"]]);
    expect(liste.filter((m) => ["13", "30", "33"].includes(m.grund))).toEqual([]);
  });

  it("gibt für Freigestellte am 31. Dezember die Jahresmeldung mit 70 ab", () => {
    const liste = alle(eingabe(ganz, [frei("2026-07-01")]));
    expect(mitGrund(liste, "70").map(zeitraum)).toEqual([["01.07.2026", "31.12.2026"]]);
  });

  it("teilt einen Monat nicht selbst auf, sondern verlangt das Entgelt", () => {
    const liste = alle(eingabe([...halbjahr, 7, 8, 9], [frei("2026-07-15")], { austritt: "2026-09-30" }));
    for (const grund of ["71", "72"]) {
      const [m] = mitGrund(liste, grund);
      expect(m!.vollstaendig).toBe(false);
      expect(m!.hinweise.join()).toContain("Im Monat 07/2026 liegt der Schnitt mitten im Monat; abgerechnet sind 4.000,00");
    }
  });
});

describe("Vorzeitiger Lohnnachweis (DGUV, Verfahrensbeschreibung 2.4)", () => {
  it("nennt je Anlass Grund und letzten Tag, auch am 31. Dezember", () => {
    const im = (jahr: number, ...enden: LohnEnde[]) => uvTeile(enden, jahr, "1", [])[0]!.ende;
    expect(im(2026, { art: "schliessung", tag: "2026-12-31" })).toEqual({ grund: "UV05", letzterTag: "2026-12-31" });
    expect(im(2026, { art: "ohne-beschaeftigte", tag: "2026-08-31" })).toEqual({ grund: "UV07", letzterTag: "2026-08-31" });
    expect(im(2026, { art: "insolvenz", tag: "2026-07-15" })).toEqual({ grund: "UV08", letzterTag: "2026-07-14" });
    // Wechsel zum Jahresanfang: Der letzte Tag liegt im alten Jahr
    expect(im(2026, { art: "programmwechsel", tag: "2027-01-01" })).toEqual({ grund: "UV06", letzterTag: "2026-12-31" });
    expect(im(2027, { art: "programmwechsel", tag: "2027-01-01" })).toBeNull();
    expect(im(2026, { art: "schliessung", tag: "2026-10-31" }, { art: "insolvenz", tag: "2026-07-01" })?.grund).toBe("UV08");
  });
});

describe("An- und Abmeldung zusammen (§ 8 Abs. 2 DEÜV)", () => {
  const kurz = { eintritt: "2026-05-01", austritt: "2026-05-31" };
  it("nur, solange die Anmeldung nicht abgegeben ist", () => {
    const liste = alle(eingabe([5], [], kurz));
    expect(liste.filter((m) => ["10", "30", "40"].includes(m.grund)).map((m) => m.grund)).toEqual(["40"]);
    expect(mitGrund(liste, "40")[0]).toMatchObject({ frist: "2026-06-12" });
    expect(zeitraum(mitGrund(liste, "40")[0]!)).toEqual(["01.05.2026", "31.05.2026"]);
    const einzeln = alle(eingabe([5], [], kurz, ["anmeldung:e1:2026-05-01"]));
    expect(einzeln.filter((m) => ["10", "30", "40"].includes(m.grund)).map((m) => m.grund)).toEqual(["10", "30"]);
  });
});

describe("Sondermeldung (§ 11 DEÜV)", () => {
  it("meldet eine Zahlung nach dem Austritt für den letzten Monat der Beschäftigung", () => {
    const e = eingabe([1, 2], [], { austritt: "2026-02-28" });
    const p = lohnposten("urlaubsabgeltung", LOHNARTEN.urlaubsabgeltung, { betrag: 800_00, menge: null, satz: null, bezeichnung: "" }, null);
    if (!p.ok) throw new Error(p.meldung);
    const jahresstand = {
      svTage: 60,
      arbeitslohn: 8000_00,
      freibetrag: 0,
      hinzurechnung: 0,
      beitragspflichtig: { kv: 8000_00, pv: 8000_00, rvAv: 8000_00 },
      einmalig: 0,
    };
    const r = lohnabrechnung({ jahr: 2026, monat: 4, stammdaten: e.person.lohn, bundesland: "BW", posten: [p.posten], jahresstand });
    if (!r.ok) throw new Error(r.meldung);
    const april: SvAbrechnung = { jahr: 2026, monat: 4, person: e.person, svBrutto: r.svBrutto, sv: r.sv };
    const [m] = mitGrund(alle({ ...e, abrechnungen: [...e.abrechnungen, april] }), "54");
    expect(zeitraum(m!)).toEqual(["01.02.2026", "28.02.2026"]);
    expect(feld(m!, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("800");
  });

  it("meldet nach der Märzklausel den Monat des Austritts, nicht den Dezember (§ 23a Abs. 4 SGB IV)", () => {
    const e = eingabe([9, 10], [], { austritt: "2026-10-31" });
    const [vorher] = e.abrechnungen;
    const einmalig = { kvPv: 800_00, rvAv: 800_00, kv: 0, pv: 0, rv: 0, av: 0, vorjahr: 2026 };
    const februar: SvAbrechnung = { ...vorher!, jahr: 2027, monat: 2, svBrutto: 800_00, sv: { ...vorher!.sv, einmalig } };
    const [m] = weitereMeldungen({ ...e, abrechnungen: [...e.abrechnungen, februar] }, 2027).filter((x) => x.grund === "54");
    expect(zeitraum(m!)).toEqual(["01.10.2026", "31.10.2026"]);
    expect(m!.hinweise.join(" ")).toContain("Ist die Abmeldung noch nicht abgegeben");
  });
});

describe("UV-Jahresmeldung (§ 28a Abs. 2a SGB IV)", () => {
  it("nennt das ganze Kalenderjahr, das Entgelt bis zum Höchstbetrag und den 16. Februar", () => {
    const [m] = mitGrund(alle(eingabe([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [])), "92");
    expect(m).toMatchObject({ frist: "2027-02-16", vollstaendig: true });
    expect(zeitraum(m!)).toEqual(["01.01.2026", "31.12.2026"]);
    expect(feld(m!, "Beitragspflichtiges Entgelt zur Unfallversicherung in Euro")).toBe("40000");
    expect(feld(m!, "Arbeitsstunden")).toBe("1900");
  });

  it("nimmt nach einem Programmwechsel die Werte der Monate davor dazu, auch in die Jahresmeldung", () => {
    const e = { ...eingabe([7, 8, 9, 10, 11, 12], []), ruht: () => false, uv: { ...UV, hoechstbetrag: () => null } };
    const mit = (uvStunden: number | null) => alle({ ...e, vortrag: () => ({ bisMonat: 6, rvEntgelt: 24_000_00, uvEntgelt: 10_000_00, uvStunden }) });
    expect(mitGrund(alle(e), "92")[0]).toMatchObject({ vollstaendig: false });
    const [m] = mitGrund(mit(1_000_00), "92");
    expect(m).toMatchObject({ vollstaendig: true });
    expect(feld(m!, "Beitragspflichtiges Entgelt zur Unfallversicherung in Euro")).toBe("34000");
    expect(feld(m!, "Arbeitsstunden")).toBe("2900");
    expect(mitGrund(mit(null), "92")[0]).toMatchObject({ vollstaendig: false });

    const jahr = mitGrund(mit(null), "50").at(-1)!;
    expect(zeitraum(jahr)).toEqual(["01.01.2026", "31.12.2026"]);
    expect(feld(jahr, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("48000");
  });
});

describe("Prüfungen ohne Meldung", () => {
  it("fragt nach der Bestätigung der Kasse erst, wenn die Anmeldung abgegeben ist", () => {
    const art = (gemeldet: string[]) => alle(eingabe([1], [], {}, gemeldet)).filter((m) => m.art === "mitgliedschaft").length;
    expect(art([])).toBe(0);
    expect(art(["anmeldung:e1:2025-01-01"])).toBe(1);
  });

  it("nennt einmal im Jahr Kinder ohne Nachweis", () => {
    const e = eingabe([1], []);
    const person = { ...e.person, kinder: [{ vorname: "Ida", geburtsdatum: "2015-05-01", nachweisAm: null }] };
    const liste = weitereMeldungen({ ...e, person }, 2026).filter((m) => m.art === "kinder");
    expect(liste.map((m) => [m.anlass, m.vollstaendig])).toEqual([
      ["2025-07-01", false],
      ["2026-07-01", false],
    ]);
  });

  it("fragt eine fehlende Versicherungsnummer ab", () => {
    const e = eingabe([1], []);
    const liste = weitereMeldungen({ ...e, person: { ...e.person, svNummer: "" } }, 2026).filter((m) => m.art === "versicherungsnummer");
    expect(liste).toHaveLength(1);
    expect(liste[0]!.abschnitte[0]!.felder.map((f) => f.name)).not.toContain("Versicherungsnummer");
  });
});
