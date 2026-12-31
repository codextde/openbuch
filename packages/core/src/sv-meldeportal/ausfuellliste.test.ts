import { describe, expect, it } from "vitest";
import { type LohnStammdaten, lohnabrechnung } from "../lohnabrechnung/index.ts";
import {
  abmeldung,
  anmeldung,
  beitragsnachweis,
  einzugsstelle,
  type Feld,
  jahresmeldung,
  MINIJOB_ZENTRALE,
  meldungen,
  type SvAbrechnung,
  type SvPerson,
  unterschiedVormonate,
  type Verhaeltnis,
  vollerEuro,
  zeilenbetraege,
} from "./index.ts";

const LOHN: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
  eintritt: "2026-01-01",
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

const ANGESTELLT: SvPerson = {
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

const MINIJOBBER: SvPerson = {
  ...ANGESTELLT,
  personalnummer: 2,
  vorname: "Max",
  svNummer: "15150390M013",
  personengruppe: "109",
  beitragsgruppen: "6100",
  lohn: { ...LOHN, art: "minijob", monatsgehalt: 520_00, umlagen: { u1: 0, u2: 0 } },
};

function abrechnung(person: SvPerson, jahr: number, monat: number, entgelt?: number): SvAbrechnung {
  const r = lohnabrechnung({ jahr, monat, stammdaten: person.lohn, geburtsdatum: person.geburtsdatum, bundesland: "BW", ...(entgelt ? { entgelt } : {}) });
  if (!r.ok) throw new Error(r.meldung);
  return { jahr, monat, person, svBrutto: r.svBrutto, sv: r.sv };
}

const wert = (felder: Feld[], name: string) => felder.find((f) => f.name === name)?.wert;
const alleFelder = (m: { abschnitte: { felder: Feld[] }[] }) => m.abschnitte.flatMap((a) => a.felder);
const cent = (text: string | undefined) => Math.round(Number(text?.replace(",", ".")) * 100);

describe("Beitragsnachweis: Schätzung und Unterschied", () => {
  const stelle = einzugsstelle(ANGESTELLT)!;
  const kopf = { einzugsstelle: stelle, ohneAbrechnung: [], steuernummer: "" };
  const werte = (b: ReturnType<typeof beitragsnachweis>) =>
    b.abschnitte.flatMap((a) => a.felder.map((f) => ({ abschnitt: a.titel, name: f.name, wert: f.wert })));

  it("rechnet das Beispiel mit 3.500 Euro in jeder Zeile nach", () => {
    // Kinderlos, Zusatzbeitrag 2,9 %, U1 1,6 %, U2 0,44 %, Werte 2026
    const bn = beitragsnachweis({ ...kopf, jahr: 2026, monat: 11, abrechnungen: [abrechnung(ANGESTELLT, 2026, 11, 3500_00)] });
    expect(bn.abschnitte[1]!.felder.map((f) => f.wert)).toEqual(["511,00", "101,50", "651,00", "91,00", "147,00", "56,00", "15,40", "5,25"]);
    expect(bn).toMatchObject({ summe: 1578_15, unterschied: 0, geschaetzt: false });
  });

  it("nimmt den Rest eines geschätzten Monats je Zeile in den nächsten Nachweis, auch über mehrere Monate", () => {
    const geschaetzt = { ...abrechnung(ANGESTELLT, 2026, 10, 3500_00), grundlage: "lohndaten" as const };
    const oktober = beitragsnachweis({ ...kopf, jahr: 2026, monat: 10, abrechnungen: [], geschaetzt: [geschaetzt] });
    expect(oktober).toMatchObject({ geschaetzt: true, summe: 1578_15 });
    expect(oktober.hinweise[0]).toContain("Erika Muster aus den Lohndaten");
    // Abgerechnet sind es im Oktober 3.800 €, im November bleibt es bei 3.500 €
    const okt = { jahr: 2026, monat: 10, abgegeben: zeilenbetraege(werte(oktober)), abrechnungen: [abrechnung(ANGESTELLT, 2026, 10, 3800_00)] };
    const vormonate = unterschiedVormonate(stelle, [okt]);
    expect(vormonate["Beiträge zur Rentenversicherung, voller Beitrag"]).toBe(55_80);
    const november = beitragsnachweis({ ...kopf, jahr: 2026, monat: 11, abrechnungen: [abrechnung(ANGESTELLT, 2026, 11, 3500_00)], vormonate });
    expect(november.unterschied).toBe(okt.abrechnungen[0]!.sv.arbeitnehmer + okt.abrechnungen[0]!.sv.arbeitgeber - 1578_15);
    expect(november.summe).toBe(1578_15 + november.unterschied);
    expect(wert(november.abschnitte[1]!.felder, "Beiträge zur Rentenversicherung, voller Beitrag")).toBe("706,80");
    expect(november.abschnitte[1]!.felder.find((f) => f.schluessel === "0100")?.hinweis).toContain("darin 55,80 aus Vormonaten");
    // Der November-Nachweis enthält den Rest schon; im Dezember bleibt nichts übrig
    const nov = { jahr: 2026, monat: 11, abgegeben: zeilenbetraege(werte(november)), abrechnungen: [abrechnung(ANGESTELLT, 2026, 11, 3500_00)] };
    expect(unterschiedVormonate(stelle, [okt, nov])).toEqual({});
  });

  it("zieht ein Guthaben ab und zeigt Zeilen, die es nur im Vormonat gab", () => {
    const vormonate = { "Umlage für Krankheitsaufwendungen (U1)": -10_00, "Beiträge zur Krankenversicherung für freiwillig Versicherte": -5_50 };
    const bn = beitragsnachweis({ ...kopf, jahr: 2026, monat: 11, abrechnungen: [abrechnung(ANGESTELLT, 2026, 11, 3500_00)], vormonate });
    expect(bn).toMatchObject({ unterschied: -15_50, summe: 1562_65 });
    expect(wert(bn.abschnitte[1]!.felder, "Beiträge zur Krankenversicherung für freiwillig Versicherte")).toBe("-5,50");
    expect(bn.hinweise.join(" ")).toContain("Guthaben");
    expect(zeilenbetraege(werte(bn))["Beiträge zur Krankenversicherung für freiwillig Versicherte"]).toBe(-5_50);
  });
});

describe("Beitragsnachweis", () => {
  it("summiert je Beitragsgruppe und Umlage, Gesamtsumme gleich allen Anteilen", () => {
    const a = abrechnung(ANGESTELLT, 2026, 11);
    const b = abrechnung({ ...ANGESTELLT, personalnummer: 3, vorname: "Eva" }, 2026, 11, 2500_00);
    const bn = beitragsnachweis({
      jahr: 2026,
      monat: 11,
      einzugsstelle: einzugsstelle(ANGESTELLT)!,
      abrechnungen: [a, b],
      ohneAbrechnung: [],
      steuernummer: "",
    });
    const felder = alleFelder(bn);
    expect(wert(felder, "Betriebsnummer der Einzugsstelle")).toBe("15027365");
    expect(wert(felder, "Zeitraum von")).toBe("01.11.2026");
    expect(wert(felder, "Zeitraum bis")).toBe("30.11.2026");
    expect(bn.formular).toBe("Beitragsnachweis › Beitragsnachweis (Allgemein, Knappschaft, See)");
    const beitraege = bn.abschnitte[1]!.felder;
    expect(beitraege.map((f) => f.schluessel ?? "")).toEqual(["1000", "", "0100", "0010", "0001", "", "", "0050"]);
    expect(cent(beitraege[0]!.wert)).toBe(a.sv.kv.an + a.sv.kv.ag + b.sv.kv.an + b.sv.kv.ag);
    expect(cent(beitraege[4]!.wert)).toBe(a.sv.pv.an + a.sv.pv.ag + b.sv.pv.an + b.sv.pv.ag);
    const summe = beitraege.reduce((s, f) => s + cent(f.wert), 0);
    expect(summe).toBe(bn.summe);
    expect(bn.summe).toBe(a.sv.arbeitnehmer + a.sv.arbeitgeber + b.sv.arbeitnehmer + b.sv.arbeitgeber);
    expect(wert(felder, "Gesamtsumme")).toBe(`${Math.floor(bn.summe / 100)},${String(bn.summe % 100).padStart(2, "0")}`);
    expect(bn.termine.nachweisBis).toBe("2026-11-23");
    expect(bn.hinweise).toEqual([]);
    expect(bn.gegenstand).toBe("beitragsnachweis:2026-11:15027365");
  });

  it("weist freiwillig Versicherte in eigenen Feldern aus und führt für privat Versicherte nur RV, AV und Umlagen ab", () => {
    const frei = { ...ANGESTELLT, lohn: { ...LOHN, monatsgehalt: 7000_00, kv: { art: "gesetzlich" as const, zusatzbeitrag: 290, freiwillig: true } } };
    const privat = {
      ...ANGESTELLT,
      personalnummer: 3,
      lohn: {
        ...LOHN,
        monatsgehalt: 7000_00,
        kv: { art: "privat" as const, basisbeitrag: 500_00, arbeitgeberzuschuss: 0, beitragKv: 600_00, beitragPv: 80_00 },
      },
    };
    const pflicht = abrechnung(ANGESTELLT, 2026, 11);
    const abrechnungen = [pflicht, abrechnung(frei, 2026, 11), abrechnung(privat, 2026, 11)];
    const bn = beitragsnachweis({ jahr: 2026, monat: 11, einzugsstelle: einzugsstelle(ANGESTELLT)!, abrechnungen, ohneAbrechnung: [], steuernummer: "" });
    const beitraege = bn.abschnitte[1]!.felder;
    expect(cent(wert(beitraege, "Beiträge zur Krankenversicherung, allgemeiner Beitrag"))).toBe(pflicht.sv.kv.an + pflicht.sv.kv.ag);
    expect(cent(wert(beitraege, "Beiträge zur Krankenversicherung für freiwillig Versicherte"))).toBe(2 * 424_31);
    expect(beitraege.reduce((s, f) => s + cent(f.wert), 0)).toBe(bn.summe);
    // Der Zuschuss geht mit dem Netto an den Beschäftigten, nicht an die Kasse
    expect(abrechnungen[2]!.sv.zuschuss).toEqual({ kv: 300_00, pv: 40_00 });
    expect(bn.hinweise.join(" ")).toMatch(/gerechnet.*9111|9111.*gerechnet/);
  });

  it("weist im Minijob Pauschalen, RV nach Befreiung getrennt und die Pauschsteuer mit Steuernummer aus", () => {
    const pflichtig = abrechnung(MINIJOBBER, 2026, 11);
    const befreit = abrechnung(
      { ...MINIJOBBER, personalnummer: 4, beitragsgruppen: "6500", lohn: { ...MINIJOBBER.lohn, minijob: { rvBefreit: true, pauschsteuer: true } } },
      2026,
      11,
    );
    const bn = beitragsnachweis({
      jahr: 2026,
      monat: 11,
      einzugsstelle: MINIJOB_ZENTRALE,
      abrechnungen: [pflichtig, befreit],
      ohneAbrechnung: [],
      steuernummer: "35/123/45678",
    });
    const felder = alleFelder(bn);
    expect(bn.formular).toBe("Beitragsnachweis › Beitragsnachweis geringfügig Beschäftigte");
    expect(wert(felder, "Betriebsnummer der Einzugsstelle")).toBe("98000006");
    expect(wert(felder, "Steuernummer des Arbeitgebers")).toBe("35/123/45678");
    // Klartext zuerst, die Norm danach (#1253)
    expect(felder.find((f) => f.name === "Steuernummer des Arbeitgebers")?.hinweis).toBe(
      "Gehört bei der Pauschsteuer für Minijobs in den Nachweis (§ 28f Abs. 3 Satz 4 SGB IV)",
    );
    // 520 € × 18,6 % = 96,72 € voll; befreit nur 15 % = 78,00 €
    expect(wert(felder, "Beiträge zur Rentenversicherung, voller Beitrag")).toBe("96,72");
    expect(wert(felder, "Pauschalbeiträge zur Rentenversicherung für geringfügig Beschäftigte")).toBe("78,00");
    // 13 % KV-Pauschale je 520 € = 67,60 €, zweimal
    expect(wert(felder, "Pauschalbeiträge zur Krankenversicherung für geringfügig Beschäftigte")).toBe("135,20");
    // 2 % Pauschsteuer je 520 € = 10,40 €, zweimal
    expect(wert(felder, "Einheitliche Pauschsteuer")).toBe("20,80");
    const beitraege = bn.abschnitte[1]!.felder;
    expect(beitraege.reduce((s, f) => s + cent(f.wert), 0)).toBe(bn.summe);
  });

  it("nennt fehlende Abrechnungen und Schlüssel, die nicht zur Rechnung passen, statt zu raten", () => {
    const abweichend = { ...ANGESTELLT, beitragsgruppen: "3111" };
    const bn = beitragsnachweis({
      jahr: 2026,
      monat: 11,
      einzugsstelle: einzugsstelle(ANGESTELLT)!,
      abrechnungen: [abrechnung(abweichend, 2026, 11)],
      ohneAbrechnung: ["Eva Muster"],
      steuernummer: "",
    });
    expect(bn.hinweise[0]).toContain("Ohne festgeschriebene Abrechnung nicht enthalten: Eva Muster");
    expect(bn.hinweise[1]).toBe(
      "Erika Muster: Der Beitragsgruppenschlüssel in den Stammdaten ist 3111, Haben hat aber mit 1111 gerechnet. Prüfen, bevor du abtippst.",
    );
  });

  it("meldet eine fehlende Betriebsnummer der Kasse als fehlende Pflichtangabe", () => {
    const ohne = { ...ANGESTELLT, krankenkasseBetriebsnummer: "" };
    const bn = beitragsnachweis({ jahr: 2026, monat: 11, einzugsstelle: einzugsstelle(ohne)!, abrechnungen: [], ohneAbrechnung: [], steuernummer: "" });
    expect(bn.abschnitte[0]!.felder[0]).toMatchObject({ name: "Betriebsnummer der Einzugsstelle", wert: "", fehlt: true });
  });
});

describe("DEÜV-Meldungen", () => {
  const eingabe = (person: SvPerson, abrechnungen: SvAbrechnung[] = [], zahltage: string[] = []) => ({
    employeeId: "e1",
    person,
    abrechnungen,
    zahltage,
    steuernummer: "35/123/45678",
  });

  it("rundet auf volle Euro wie § 5 Abs. 4 DEÜV", () => {
    expect(vollerEuro(1234_49)).toBe("1234");
    expect(vollerEuro(1234_50)).toBe("1235");
    expect(vollerEuro(0)).toBe("0");
  });

  it("Anmeldung mit Meldegrund 10, Stammdaten, Schlüsseln und Frist; Staatsangehörigkeit offen statt geraten", () => {
    const m = anmeldung(eingabe({ ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2026-11-01" } }, [], ["2026-11-30"]));
    const felder = alleFelder(m);
    expect(m.formular).toBe("SV-Meldungen › Anmeldung › 10 Beginn der Beschäftigung");
    expect(wert(felder, "Meldegrund")).toBe("10");
    expect(wert(felder, "Beschäftigungszeit von")).toBe("01.11.2026");
    expect(wert(felder, "Versicherungsnummer")).toBe("15150390M005");
    expect(wert(felder, "Beitragsgruppe")).toBe("1111");
    expect(wert(felder, "Tätigkeitsschlüssel")).toBe("431143112");
    expect(felder.find((f) => f.name === "Staatsangehörigkeit")).toMatchObject({ wert: "" });
    expect(felder.find((f) => f.name === "Statuskennzeichen")).toMatchObject({ wert: "" });
    expect(m.frist).toBe("2026-11-30");
    expect(m.vollstaendig).toBe(true);
    expect(m.gegenstand).toBe("anmeldung:e1:2026-11-01");
  });

  it("Statuskennzeichen 1 für Angehörige, 2 für geschäftsführende Gesellschafter (§ 28a Abs. 3 Satz 2 Nr. 1 d und e SGB IV)", () => {
    const kennzeichen = (verhaeltnis: Verhaeltnis) => {
      const angaben = { geschlecht: "", geburtsname: "", geburtsort: "", geburtsland: "", staatsangehoerigkeit: "", verhaeltnis };
      return alleFelder(anmeldung(eingabe({ ...ANGESTELLT, angaben, lohn: { ...LOHN, eintritt: "2026-11-01" } }, [], ["2026-11-30"]))).find(
        (f) => f.name === "Statuskennzeichen",
      )!;
    };
    expect([kennzeichen("").wert, kennzeichen("familie").wert, kennzeichen("gesellschafter").wert]).toEqual(["", "1", "2"]);
    expect(kennzeichen("familie").hinweis).toContain("§ 7a Abs. 1 Satz 2 SGB IV");
  });

  it("fehlende Versicherungsnummer und Tätigkeitsschlüssel als Hinweis und unvollständig", () => {
    const m = anmeldung(eingabe({ ...ANGESTELLT, svNummer: "", taetigkeitsschluessel: "" }));
    expect(m.vollstaendig).toBe(false);
    expect(
      alleFelder(m)
        .filter((f) => f.fehlt)
        .map((f) => f.name),
    ).toEqual(["Versicherungsnummer", "Geschlecht", "Geburtsort", "Geburtsland", "Staatsangehörigkeit", "Tätigkeitsschlüssel"]);
    expect(m.hinweise[0]).toContain("Ohne Versicherungsnummer");
    // Mit den Angaben nach § 5 Abs. 7 DEÜV geht es ohne Nummer
    const angaben = { geschlecht: "w", geburtsname: "", geburtsort: "Bühl", geburtsland: "Deutschland", staatsangehoerigkeit: "deutsch" };
    expect(anmeldung(eingabe({ ...ANGESTELLT, svNummer: "", angaben })).vollstaendig).toBe(true);
  });

  describe("Wechsel im Lauf der Beschäftigung (§ 12 DEÜV)", () => {
    const wechselliste = (erst: SvPerson, dann: SvPerson, abMonat: string, abrechnungen: SvAbrechnung[] = [], zahltage: string[] = []) => {
      const personImMonat = (jahr: number, monat: number) => (`${jahr}-${String(monat).padStart(2, "0")}` < abMonat ? erst : dann);
      return meldungen({ ...eingabe(dann, abrechnungen, zahltage), personImMonat, sofortmeldung: false }, 2027);
    };
    const kurz = (liste: ReturnType<typeof meldungen>) =>
      liste.map((m) => `${m.grund} ${m.anlass} ${wert(alleFelder(m), "Betriebsnummer der Einzugsstelle")} bis ${m.frist}`);

    it("neue Krankenkasse: Abmeldung 31 bei der alten, Anmeldung 11 bei der neuen, je mit dem eigenen Entgelt", () => {
      const erst = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2026-10-01" } };
      const dann = { ...erst, krankenkasse: "BARMER", krankenkasseBetriebsnummer: "42938966" };
      const abr = [abrechnung(erst, 2026, 10), abrechnung(erst, 2026, 11), abrechnung(dann, 2026, 12)];
      const liste = wechselliste(erst, dann, "2026-12", abr, ["2026-10-30", "2026-11-30", "2026-12-30"]);
      expect(kurz(liste).slice(0, 4)).toEqual([
        "10 2026-10-01 15027365 bis 2026-10-30",
        "31 2026-11-30 15027365 bis 2026-12-30",
        "11 2026-12-01 42938966 bis 2026-12-30",
        "50 2026-12-31 42938966 bis 2027-02-15",
      ]);
      const [, ab, , jahr] = liste.map((m) => alleFelder(m));
      expect([wert(ab!, "Beschäftigungszeit von"), wert(ab!, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")]).toEqual(["01.10.2026", "8000"]);
      expect([wert(jahr!, "Beschäftigungszeit von"), wert(jahr!, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")]).toEqual(["01.12.2026", "4000"]);
      expect(liste[1]!.formular).toBe("SV-Meldungen › Abmeldung › 31 Krankenkassenwechsel");
    });

    it("Midijob mit 610 € wird zum Januar 2027 Minijob: 31 bei der Kasse, 11 bei der Minijob-Zentrale, keine Jahresmeldung für 2026", () => {
      const erst = { ...ANGESTELLT, lohn: { ...LOHN, monatsgehalt: 610_00, eintritt: "2026-01-01" } };
      const dann = { ...MINIJOBBER, lohn: { ...MINIJOBBER.lohn, monatsgehalt: 610_00, eintritt: "2026-01-01" } };
      expect(kurz(wechselliste(erst, dann, "2027-01"))).toEqual([
        "10 2026-01-01 15027365 bis 2026-02-12",
        "31 2026-12-31 15027365 bis 2027-02-12",
        "11 2027-01-01 98000006 bis 2027-02-12",
        "50 2027-12-31 98000006 bis 2028-02-15",
      ]);
    });

    it("andere Beitragsgruppe: 32 und 12; aus dem Geschäftsführer ohne SV-Pflicht wird mit 10 ein Beschäftigter", () => {
      const erst = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2027-01-01" } };
      const freiwillig = { ...erst, beitragsgruppen: "9111" };
      expect(wechselliste(erst, freiwillig, "2027-07").map((m) => m.grund)).toEqual(["10", "32", "12", "50"]);
      const ggf: SvPerson = { ...erst, personengruppe: "", beitragsgruppen: "", lohn: { ...erst.lohn, art: "ggf" } };
      expect(kurz(wechselliste(ggf, erst, "2027-07"))[0]).toMatch(/^10 2027-07-01/);
    });
  });

  it("lässt Beginn und Entgelt offen, wenn eine Abrechnung den Lohndaten widerspricht; ruhende Monate fehlen nicht", () => {
    const person = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2026-10-01" } };
    const andere = { ...person, krankenkasse: "BARMER", krankenkasseBetriebsnummer: "42938966" };
    const jahr = jahresmeldung(eingabe(person, [abrechnung(andere, 2026, 10), abrechnung(person, 2026, 11), abrechnung(person, 2026, 12)]), 2026);
    expect(jahr.hinweise[0]).toMatch(/^In 10\/2026 ist mit anderer/);
    for (const name of ["Beschäftigungszeit von", "Beitragspflichtiges Bruttoarbeitsentgelt in Euro"])
      expect(alleFelder(jahr).find((f) => f.name === name)).toMatchObject({ wert: "", fehlt: true });
    const ruhend = jahresmeldung({ ...eingabe(person, [abrechnung(person, 2026, 10)]), ruht: (_, monat) => monat > 10 }, 2026);
    expect(wert(alleFelder(ruhend), "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("4000");
  });

  it("Jahresmeldung mit dem RV-pflichtigen Entgelt des Jahres in vollen Euro", () => {
    const person = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2026-10-01" } };
    const abr = [10, 11, 12].map((m) => abrechnung(person, 2026, m));
    const m = jahresmeldung(eingabe(person, abr, ["2027-01-29"]), 2026);
    const felder = alleFelder(m);
    expect(wert(felder, "Meldegrund")).toBe("50");
    expect(wert(felder, "Beschäftigungszeit von")).toBe("01.10.2026");
    expect(wert(felder, "Beschäftigungszeit bis")).toBe("31.12.2026");
    expect(wert(felder, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("12000");
    expect(wert(felder, "Kennzeichen Übergangsbereich")).toBe("0");
    expect(felders(felder)).not.toContain("Entgelt Rentenberechnung in Euro");
    expect(m.frist).toBe("2027-01-29");
    expect(m.vollstaendig).toBe(true);
  });

  it("lässt das Entgelt leer, solange ein Monat ohne festgeschriebene Abrechnung ist", () => {
    const person = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2026-10-01" } };
    const m = jahresmeldung(eingabe(person, [abrechnung(person, 2026, 10)]), 2026);
    expect(alleFelder(m).find((f) => f.name === "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toMatchObject({ wert: "", fehlt: true });
    expect(m.hinweise[0]).toBe("Ohne festgeschriebene Abrechnung: 11/2026, 12/2026. Das Entgelt steht erst da, wenn alle Monate abgerechnet sind.");
    expect(m.vollstaendig).toBe(false);
  });

  it("meldet im Übergangsbereich die reduzierte Einnahme, Kennzeichen 1 und das Entgelt für die Rentenberechnung", () => {
    const person = { ...ANGESTELLT, lohn: { ...LOHN, monatsgehalt: 1200_00, eintritt: "2026-11-01" } };
    const abr = [11, 12].map((m) => abrechnung(person, 2026, m));
    const felder = alleFelder(jahresmeldung(eingabe(person, abr), 2026));
    const reduziert = abr.reduce((s, a) => s + a.sv.bemessung.rvAv, 0);
    expect(reduziert).toBeLessThan(2400_00);
    expect(wert(felder, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe(vollerEuro(reduziert));
    expect(wert(felder, "Kennzeichen Übergangsbereich")).toBe("1");
    expect(wert(felder, "Entgelt Rentenberechnung in Euro")).toBe("2400");
  });

  it("Abmeldung ab Jahresbeginn bis zum Ende, Minijob mit Angaben zur Steuer", () => {
    const person = { ...MINIJOBBER, lohn: { ...MINIJOBBER.lohn, eintritt: "2025-06-01", austritt: "2026-02-28" } };
    // 2025 hat Haben keine Werte; die Abmeldung braucht nur die Monate 2026
    const abr = [1, 2].map((m) => abrechnung(person, 2026, m));
    const m = abmeldung(eingabe(person, abr, ["2026-03-31"]))!;
    const felder = alleFelder(m);
    expect(m.formular).toBe("SV-Meldungen › Abmeldung › 30 Ende der Beschäftigung");
    expect(wert(felder, "Betriebsnummer der Einzugsstelle")).toBe("98000006");
    expect(wert(felder, "Beschäftigungszeit von")).toBe("01.01.2026");
    expect(wert(felder, "Beschäftigungszeit bis")).toBe("28.02.2026");
    expect(wert(felder, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("1040");
    expect(wert(felder, "Steuernummer des Arbeitgebers")).toBe("35/123/45678");
    expect(wert(felder, "Steuer-ID des Beschäftigten")).toBe("65929970489");
    expect(wert(felder, "Art der Besteuerung")).toBe("Pauschsteuer 2 %");
    // Sechs Wochen nach dem 28. Februar wäre der 11. April; der nächste Zahltag kommt früher
    expect(m.frist).toBe("2026-03-31");
  });

  it("Kurzfristig: an die Minijob-Zentrale mit Entgelt 0 und Art der Krankenversicherung, ohne Jahresmeldung (§ 28a Abs. 9 und 9a SGB IV)", () => {
    const lohn: LohnStammdaten = {
      ...LOHN,
      art: "minijob",
      monatsgehalt: 600_00,
      eintritt: "2025-12-01",
      austritt: "2026-02-28",
      minijob: { rvBefreit: false, pauschsteuer: false },
      kurzfristig: { berufsmaessig: "", landwirtschaft: false, sofort: false },
    };
    const person: SvPerson = { ...MINIJOBBER, personengruppe: "110", beitragsgruppen: "0000", lohn };
    const alle = meldungen(
      eingabe(
        person,
        [1, 2].map((m) => abrechnung(person, 2026, m)),
        ["2026-03-31"],
      ),
      2026,
    );
    expect(alle.map((m) => `${m.art} ${m.anlass}`)).toEqual(["anmeldung 2025-12-01", "sofortmeldung 2025-12-01", "abmeldung 2026-02-28"]);
    const anmeldung = alleFelder(alle[0]!);
    expect(wert(anmeldung, "Betriebsnummer der Einzugsstelle")).toBe("98000006");
    expect(wert(anmeldung, "Art der Krankenversicherung")).toBe("gesetzlich");
    expect(anmeldung.some((f) => f.name === "Befreiung von der Rentenversicherungspflicht")).toBe(false);
    expect(alle[0]!.hinweise.join(" ")).toContain("§ 13 Abs. 2 DEÜV");
    const abmeldung = alleFelder(alle[2]!);
    expect(wert(abmeldung, "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toBe("0");
    expect(wert(abmeldung, "Art der Besteuerung")).toBe("keine Pauschsteuer");
  });

  it("Minijob unter der Mindestbemessung: Entgelt offen statt geraten", () => {
    const person = { ...MINIJOBBER, lohn: { ...MINIJOBBER.lohn, monatsgehalt: 150_00, eintritt: "2026-12-01" } };
    const m = jahresmeldung(eingabe(person, [abrechnung(person, 2026, 12)]), 2026);
    expect(alleFelder(m).find((f) => f.name === "Beitragspflichtiges Bruttoarbeitsentgelt in Euro")).toMatchObject({ wert: "", fehlt: true });
    expect(m.hinweise.join(" ")).toContain("Mindestbeitragsbemessungsgrundlage");
  });

  it("meldungen: Anmeldung, Sofortmeldung, Jahresmeldungen bis zur Abmeldung; keine Jahresmeldung bei Ende am 31.12.", () => {
    const arten = (p: SvPerson, bis: number) => meldungen(eingabe(p), bis).map((m) => `${m.art} ${m.anlass}`);
    expect(arten({ ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2025-07-01" } }, 2026)).toEqual([
      "anmeldung 2025-07-01",
      "sofortmeldung 2025-07-01",
      "jahresmeldung 2025-12-31",
      "jahresmeldung 2026-12-31",
    ]);
    expect(arten({ ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2025-07-01", austritt: "2025-12-31" } }, 2026)).toEqual([
      "anmeldung 2025-07-01",
      "sofortmeldung 2025-07-01",
      "abmeldung 2025-12-31",
    ]);
    expect(meldungen(eingabe({ ...ANGESTELLT, lohn: { ...LOHN, art: "ggf" } }), 2026)).toEqual([]);
  });

  it("Sofortmeldung nach Wirtschaftszweig: mit Frist zum ersten Arbeitstag oder gar nicht (§ 28a Abs. 4 SGB IV)", () => {
    const p = { ...ANGESTELLT, lohn: { ...LOHN, eintritt: "2025-07-01" } };
    const mit = (sofort: boolean | null) => meldungen({ ...eingabe(p), sofortmeldung: sofort }, 2025).filter((m) => m.art === "sofortmeldung");
    expect(mit(true).map((m) => m.frist)).toEqual(["2025-07-01"]);
    expect(mit(null).map((m) => m.frist)).toEqual([null]);
    expect(mit(false)).toEqual([]);
  });
});

const felders = (felder: Feld[]) => felder.map((f) => f.name);
