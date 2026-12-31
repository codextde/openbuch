import { describe, expect, it } from "vitest";
import { auswerten, type MitarbeiterWerte, NEUER_MITARBEITER, type Texte, texte } from "../mitarbeiter-pruefung.ts";
import { aenderungen } from "./lohnwerte-text.ts";
import { abgeleiteteSchluessel, einordnung, LEERE_ANGABEN, NEUES_KIND } from "./mitarbeiter-zusatz.ts";

const gut: MitarbeiterWerte = {
  ...NEUER_MITARBEITER,
  art: "beschaeftigt",
  vorname: "Lena",
  nachname: "Beispiel",
  geburtsdatum: "1990-05-12",
  eintritt: "2027-01-01",
  monatsgehalt: 300000,
};
const pruefen = (aenderung: Partial<MitarbeiterWerte> = {}, text: Partial<Texte> = {}) => {
  const w = { ...gut, ...aenderung };
  return auswerten(w, { ...texte(w), ...text });
};

describe("Zusatzfelder des Mitarbeiterformulars", () => {
  it("liest Arbeitszeit, Urlaub und Beträge; ohne Stunden bleibt die Arbeitszeit leer", () => {
    const { werte, fehler } = pruefen({}, { tag0: "8", tag1: "7,5", tag4: "0,25", urlaubstage: "27,5", freibetrag: "120,00", sonderzahlungen: "3.000,00" });
    expect(werte).toMatchObject({ arbeitszeit: [800, 750, 0, 0, 25, 0, 0], urlaubstage: 275, freibetrag: 12000, sonderzahlungen: 300000 });
    expect(Object.values(fehler).every((f) => f === null)).toBe(true);
    expect(pruefen().werte).toMatchObject({ arbeitszeit: [], urlaubstage: null });
    // Hin und zurück ergibt dieselben Texte
    expect(texte(werte)).toMatchObject({ tag0: "8", tag1: "7,5", tag2: "", tag4: "0,25", urlaubstage: "27,5" });
  });

  it("meldet, was sich nicht lesen lässt, am Feld", () => {
    const { fehler } = pruefen({}, { tag0: "25", tag1: "acht", urlaubstage: "27,3", hinzurechnung: "-1" });
    expect(fehler).toMatchObject({
      tag0: expect.stringContaining("0 bis 24"),
      tag1: expect.stringContaining("0 bis 24"),
      urlaubstage: expect.any(String),
      hinzurechnung: expect.any(String),
    });
  });

  it("verlangt Geburtsdaten der Kinder und einen Nachweis nach der Geburt", () => {
    const kinder = [NEUES_KIND, { ...NEUES_KIND, geburtsdatum: "2020-05-01", nachweisAm: "2020-04-30" }, { ...NEUES_KIND, geburtsdatum: "2020-05-01" }];
    const { fehler } = pruefen({ angaben: { ...LEERE_ANGABEN, elternteil: true, kinder } });
    expect(fehler).toMatchObject({ kind0: "Wähle das Geburtsdatum.", nachweis1: "Der Nachweis liegt vor der Geburt.", kind2: null, nachweis2: null });
  });

  it("leitet die Schlüssel ab und verlangt für andere einen Grund", () => {
    expect(abgeleiteteSchluessel(gut)).toMatchObject({ personengruppe: "101", beitragsgruppen: "1111" });
    expect(abgeleiteteSchluessel({ ...gut, krankenversicherung: "privat" })?.beitragsgruppen).toBe("0110");
    expect(abgeleiteteSchluessel({ ...gut, kvFreiwillig: true })?.beitragsgruppen).toBe("9111");
    expect(abgeleiteteSchluessel({ ...gut, art: "minijob", rvBefreit: true })).toMatchObject({ personengruppe: "109", beitragsgruppen: "6500" });
    expect(abgeleiteteSchluessel({ ...gut, art: "ggf" })).toBeNull();
    expect(pruefen({ beitragsgruppen: "1111" }).fehler.schluesselNotiz).toBeNull();
    expect(pruefen({ beitragsgruppen: "0111" }).fehler.schluesselNotiz).toBe("Schreib dazu, warum andere Schlüssel gelten.");
    expect(pruefen({ beitragsgruppen: "0111", schluesselNotiz: "Mit der Kasse geklärt" }).fehler.schluesselNotiz).toBeNull();
  });

  it("leitet die Schlüssel besonderer Beschäftigungen und bei Rente ab", () => {
    const schluessel = (w: Partial<MitarbeiterWerte>) => {
      const s = abgeleiteteSchluessel({ ...gut, ...w })!;
      return `${s.personengruppe} ${s.beitragsgruppen}`;
    };
    expect(schluessel({ gruppe: "azubi", monatsgehalt: 1000_00 })).toBe("102 1111");
    expect(schluessel({ gruppe: "azubi", monatsgehalt: 325_00 })).toBe("121 1111");
    expect(schluessel({ gruppe: "werkstudent" })).toBe("106 0100");
    expect(schluessel({ gruppe: "zwischenpraktikum" })).toBe("190 0000");
    expect(schluessel({ gruppe: "schueler" })).toBe("101 1101");
    const rentner = { geburtsdatum: "1955-01-10", rente: { art: "altersvollrente" as const, verzichtAb: null } };
    expect(schluessel(rentner)).toBe("119 3321");
    expect(schluessel({ ...rentner, art: "minijob" })).toBe("109 6500");
    const werk = { name: "Versorgungswerk", mitgliedsnummer: "", firmenzahler: true, iban: "" };
    expect(schluessel({ versorgungswerk: werk, krankenversicherung: "privat" })).toBe("101 0010");
    expect(abgeleiteteSchluessel({ ...gut, gruppe: "werkstudent" })?.grund).toBe(
      "frei in Kranken- und Pflegeversicherung, frei in der Arbeitslosenversicherung",
    );
  });

  it("meldet Rente und Versorgungswerk am Feld und vergisst, was nicht zur Art gehört", () => {
    const werk = { name: "Ärzteversorgung", mitgliedsnummer: "", firmenzahler: true, iban: "" };
    expect(pruefen({ versorgungswerk: werk }).fehler).toMatchObject({ versorgungswerk: null, versorgungswerkIban: expect.stringContaining("fehlt die IBAN") });
    expect(pruefen({ versorgungswerk: { ...werk, name: "" } }).fehler).toMatchObject({
      versorgungswerk: expect.stringContaining("Name"),
      versorgungswerkIban: null,
    });
    expect(pruefen({ versorgungswerk: { ...werk, iban: "DE00" } }).fehler.versorgungswerkIban).toBe("Trag eine gültige IBAN ein.");
    expect(pruefen({ gruppe: "azubi", rente: { art: "altersvollrente", verzichtAb: null } }).fehler.rente).toContain("rechnet OpenBuch nicht");
    const minijob = pruefen({ art: "minijob", versorgungswerk: werk, aktivrenteBestaetigt: true });
    expect(minijob.werte).toMatchObject({ versorgungswerk: null, aktivrenteBestaetigt: false });
    expect(minijob.fehler.versorgungswerkIban).toBeNull();
    // Die Gruppe bleibt nur, wenn sie zur Art passt
    expect(pruefen({ gruppe: "azubi" }).werte.gruppe).toBe("azubi");
    expect(pruefen({ art: "minijob", gruppe: "azubi" }).werte.gruppe).toBe("");
  });

  it("nennt in der Ausbildung weder Minijob noch Übergangsbereich", () => {
    for (const monatsgehalt of [400_00, 1200_00]) expect(einordnung({ ...gut, gruppe: "azubi", monatsgehalt }, 2027)).toBeNull();
    expect(einordnung({ ...gut, gruppe: "werkstudent", monatsgehalt: 400_00 }, 2027)?.text).toContain("Minijob");
  });

  it("ordnet das Entgelt mit Sonderzahlungen ein: Minijob, Übergangsbereich, darüber", () => {
    const lage = (art: "minijob" | "beschaeftigt", monatsgehalt: number, sonderzahlungen = 0, dienstwagen: MitarbeiterWerte["dienstwagen"] = null) =>
      einordnung({ art, gruppe: "", monatsgehalt, sonderzahlungen, dienstwagen }, 2027);
    expect(lage("minijob", 63300)).toBeNull();
    // 600 € und 600 € im Dezember sind 650 € im Monat
    expect(lage("minijob", 60000, 60000)).toMatchObject({ ton: "warn", uebergangsbereich: false });
    expect(lage("beschaeftigt", 60000)).toMatchObject({ ton: "warn", uebergangsbereich: false });
    expect(lage("beschaeftigt", 150000)).toMatchObject({ ton: "info", uebergangsbereich: true });
    expect(lage("beschaeftigt", 195000, 1200000)).toBeNull();
    expect(lage("beschaeftigt", 300000)).toBeNull();
    // 1.500 € und 1 % von 60.000 € sind 2.100 €, darüber gibt es keinen Übergangsbereich
    const wagen = { listenpreis: 60_000_00, antrieb: "verbrenner" as const, entfernungKm: 0, ab: "2027-01-01", bis: null };
    expect(lage("beschaeftigt", 150000, 0, wagen)).toBeNull();
    expect(lage("beschaeftigt", 60000, 0, wagen)?.text.replaceAll("\u00a0", " ")).toContain("1.200,00 € im Monat mit Dienstwagen liegen im Übergangsbereich");
  });

  it("nennt Änderungen der Lohndaten in Worten", () => {
    const { angaben: _, ...vorher } = gut;
    expect(aenderungen(vorher, { ...vorher, monatsgehalt: 320000, steuerklasse: 3, arbeitszeit: [800, 800, 800, 800, 800, 0, 0] })).toEqual([
      { name: "Monatsgehalt", vorher: "3.000,00 €", nachher: "3.200,00 €" },
      { name: "Steuerklasse", vorher: "I", nachher: "III" },
      { name: "Arbeitszeit", vorher: "leer", nachher: "40,00 Stunden in der Woche" },
    ]);
    expect(aenderungen(vorher, vorher)).toEqual([]);
  });
});
