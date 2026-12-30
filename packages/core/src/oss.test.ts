import { describe, expect, it } from "vitest";
import {
  ossAbgabefrist,
  ossBerichtigungBis,
  ossBerichtigungen,
  ossErklaert,
  type OssGemeldet,
  type OssEintrag,
  ossGiltAm,
  ossImportdatei,
  ossProbleme,
  ossRundungen,
  type OssPruefung,
  ossQuartalTage,
  ossQuartalVon,
  type OssUmsatz,
  ossWechselProblem,
  ossZahlung,
  ossZeilen,
  ossZeilenProbleme,
  ossZielland,
} from "./oss.ts";
import { euGebiet, euRegelsatz, euSatzArt, euSteuersaetzeAm, EU_ZIELLAENDER } from "./eu-steuersaetze.ts";

const umsatz = (werte: Partial<OssUmsatz>): OssUmsatz => ({
  quartal: { jahr: 2026, quartal: 3 },
  behandlung: "oss_ware",
  land: "FR",
  satz: 2000,
  tag: "2026-08-10",
  netto: 10_000,
  steuer: 2_000,
  ...werte,
});

describe("Steuersätze der Zielländer", () => {
  it("Jedes andere EU-Land hat an jedem Tag seit Beginn des Verfahrens einen Regelsatz", () => {
    expect(EU_ZIELLAENDER).toHaveLength(26);
    for (const land of EU_ZIELLAENDER)
      for (const tag of ["2021-07-01", "2024-01-01", "2026-12-31"]) expect(euRegelsatz(land, tag), `${land} ${tag}`).not.toBeNull();
  });

  it("Ein geänderter Satz gilt ab seinem Tag: Finnland 25,5 % ab 1. September 2024", () => {
    expect(euRegelsatz("FI", "2024-08-31")).toBe(2400);
    expect(euRegelsatz("FI", "2024-09-01")).toBe(2550);
    expect(euSatzArt("FI", 2400, "2024-09-01")).toBeNull();
  });

  it("Der Regelsatz steht zuerst, Monaco rechnet wie Frankreich", () => {
    expect(euSteuersaetzeAm("FR", "2026-08-10").map((s) => s.satz)).toEqual([2000, 1000, 550, 210]);
    expect(euRegelsatz("MC", "2026-08-10")).toBe(2000);
  });

  it("Madeira und Azoren haben eigene Sätze; ihr Regelsatz folgt der Postleitzahl", () => {
    expect(euGebiet("PT", "9000-018")).toBe("Madeira");
    expect(euGebiet("PT", "9400-161")).toBe("Madeira");
    expect(euGebiet("PT", "PT-9500-150")).toBe("Azoren");
    expect(euGebiet("PT", "1990-096")).toBeNull();
    expect(euGebiet("FR", "95000")).toBeNull();
    expect(euRegelsatz("PT", "2026-08-10", "9000-018")).toBe(2200);
    expect(euRegelsatz("PT", "2026-08-10", "9900-011")).toBe(1600);
    expect(euRegelsatz("PT", "2026-08-10", "1990-096")).toBe(2300);
    const im = (tag: string, gebiet: string) => euSteuersaetzeAm("PT", tag).flatMap((s) => (s.gebiet?.includes(gebiet) ? [s.satz] : []));
    expect(im("2024-09-30", "Madeira")).toEqual([2200, 1200, 500]);
    expect(im("2024-10-01", "Madeira")).toEqual([2200, 1200, 400]);
    expect(im("2024-10-01", "Azoren")).toEqual([1600, 900, 400]);
    // Jeder Satz steht je Tag nur einmal zur Auswahl
    for (const tag of ["2024-09-30", "2024-10-01"]) {
      const saetze = euSteuersaetzeAm("PT", tag).map((s) => s.satz);
      expect(new Set(saetze).size, tag).toBe(saetze.length);
    }
  });

  it("Spanien: befristete Sätze für Lebensmittel", () => {
    const am = (tag: string) => euSteuersaetzeAm("ES", tag).map((s) => s.satz);
    expect(am("2024-09-30")).toEqual([2100, 1000, 500, 400]);
    expect(am("2024-10-01")).toEqual([2100, 1000, 750, 400, 200]);
    expect(am("2025-01-01")).toEqual([2100, 1000, 400]);
  });
});

describe("Wechsel zwischen deutscher Steuer und Steuer des Ziellands", () => {
  const schwelle = { ab: "2026-05-04", verfahren: "zielland", grund: "schwelle" } as const;
  const verzicht = { ab: "2026-01-01", verfahren: "zielland", grund: "verzicht" } as const;

  it("Gilt ab dem Tag des Wechsels", () => {
    expect(ossGiltAm([], "2026-08-10")).toBe(false);
    expect(ossGiltAm([schwelle], "2026-05-03")).toBe(false);
    expect(ossGiltAm([schwelle], "2026-05-04")).toBe(true);
    expect(ossGiltAm([schwelle, { ab: "2028-01-01", verfahren: "inland", grund: null }], "2028-01-01")).toBe(false);
  });

  it("Zurück geht es nur zum Jahreswechsel, nicht nach einem Jahr über der Schwelle und nach Verzicht erst nach zwei Jahren", () => {
    const zurueck = (ab: string) => ({ ab, verfahren: "inland", grund: null }) as const;
    const problem = (bisher: OssEintrag[], neu: OssEintrag, stand: { vorjahrUeberSchwelle?: boolean; angemeldet?: boolean } = {}) =>
      ossWechselProblem(bisher, neu, { vorjahrUeberSchwelle: false, angemeldet: false, ...stand });
    expect(problem([schwelle], zurueck("2026-07-01"))).toContain("1. Januar");
    expect(problem([schwelle], zurueck("2027-01-01"), { vorjahrUeberSchwelle: true })).toContain("über der Schwelle");
    expect(problem([schwelle], zurueck("2028-01-01"))).toBeNull();
    expect(problem([verzicht], zurueck("2027-01-01"))).toContain("bis Ende 2027 (§ 3f Satz 3 UStG)");
    expect(problem([{ ...verzicht, ab: "2025-02-01" }], zurueck("2026-01-01"))).toContain("bis Ende 2026 (§ 3a Abs. 5 Satz 5, § 3c Abs. 4 Satz 3 UStG)");
    expect(problem([verzicht], zurueck("2028-01-01"))).toBeNull();
    expect(problem([], zurueck("2027-01-01"))).toContain("schon die deutsche");
    expect(problem([schwelle], verzicht)).toBeNull();
    expect(problem([verzicht], schwelle)).toContain("schon");
    // Seit 2027 bedeutet die Anmeldung den Verzicht, vorher nicht
    expect(problem([schwelle], zurueck("2028-01-01"), { angemeldet: true })).toContain("§ 3f Satz 4 UStG");
    expect(problem([{ ...schwelle, ab: "2024-03-01" }], zurueck("2026-01-01"), { angemeldet: true })).toBeNull();
  });
});

describe("Prüfung einer Rechnung", () => {
  const basis: OssPruefung = {
    treatment: "oss_ware",
    taxDetails: { foreignPlace: { country: "FR", noForeignVat: false } },
    rates: [2000],
    leistungstag: "2026-08-10",
    kunde: { land: "FR", plz: "75001" },
    currency: "EUR",
    abschlag: false,
    kleinunternehmer: false,
    zielland: true,
  };
  const probleme = (werte: Partial<OssPruefung>) => ossProbleme({ ...basis, ...werte }).join(" · ");

  it("Eine vollständige Rechnung nach Frankreich geht", () => expect(probleme({})).toBe(""));

  it("Ware folgt der Lieferanschrift, digitale Leistungen dem Kunden", () => {
    expect(ossZielland("oss_ware", { land: "FR" }, { land: "AT" })).toBe("AT");
    expect(ossZielland("oss_digital", { land: "FR" }, { land: "AT" })).toBe("FR");
    expect(probleme({ lieferung: { land: "AT", plz: "1010" } })).toContain("Die Ware geht nach Österreich");
    expect(probleme({ treatment: "oss_digital", lieferung: { land: "AT", plz: "1010" } })).toBe("");
  });

  it("Gebiete außerhalb der EU-Umsatzsteuer, Deutschland und Drittländer gehen nicht", () => {
    expect(probleme({ kunde: { land: "ES", plz: "35001" }, taxDetails: { foreignPlace: { country: "ES", noForeignVat: false } }, rates: [2100] })).toContain(
      "außerhalb der EU-Umsatzsteuer",
    );
    expect(ossZielland("oss_ware", { land: "CH" })).toBeNull();
    expect(ossZielland("oss_ware", { land: "DE" })).toBeNull();
    expect(probleme({ taxDetails: { foreignPlace: { country: "CH", noForeignVat: false } } })).toContain("gehört nicht zum One-Stop-Shop");
  });

  it("USt-IdNr., fremde Währung, Abschlag und fehlender Wechsel haben eine eigene Meldung", () => {
    expect(probleme({ kunde: { land: "FR", ustId: "FR12345678901" } })).toContain("USt-IdNr.");
    expect(probleme({ currency: "SEK" })).toContain("nur in Euro");
    expect(probleme({ abschlag: true })).toContain("Abschlags- und Schlussrechnungen");
    expect(probleme({ zielland: false })).toContain("trag den Wechsel");
    expect(probleme({ treatment: "oss_dienst", zielland: false })).toBe("");
  });

  it("Ein Satz, den es im Land am Tag der Leistung nicht gibt, nennt die gültigen", () => {
    expect(probleme({ rates: [1900] })).toContain("19 % gab es in Frankreich am Tag der Leistung nicht; es gelten 20 %, 10 %, 5,5 %, 2,1 %");
  });

  it("Ohne One-Stop-Shop bleiben die deutschen Sätze, und der Fernverkauf mit deutscher Steuer fällt nach dem Wechsel auf", () => {
    const inland = { treatment: "regulaer", taxDetails: null } as const;
    expect(probleme({ ...inland, rates: [2000] })).toContain("20 % gibt es nur mit");
    const euConsumer = { country: "FR", isPrivateCustomer: true, supplyKind: "electronic_or_distance" } as never;
    expect(probleme({ ...inland, taxDetails: { foreignPlace: null, euConsumer }, rates: [1900] })).toContain("gilt hier die Steuer des Ziellands");
    expect(probleme({ ...inland, taxDetails: { foreignPlace: null, euConsumer }, rates: [1900], zielland: false })).toBe("");
  });
});

describe("Meldung je Quartal", () => {
  it("Frist ist der letzte Tag des Folgemonats, berichtigt wird bis drei Jahre danach", () => {
    const q3 = ossQuartalVon("2026-08-10");
    expect(ossQuartalTage(q3)).toEqual({ von: "2026-07-01", bis: "2026-09-30" });
    expect(ossAbgabefrist(q3)).toBe("2026-10-31");
    expect(ossAbgabefrist({ jahr: 2026, quartal: 4 })).toBe("2027-01-31");
    expect(ossBerichtigungBis({ jahr: 2026, quartal: 4 })).toBe("2030-01-31");
  });

  it("Zeilen je Art, Land und Satz; was sich aufhebt, fehlt", () => {
    const zeilen = ossZeilen([
      umsatz({}),
      umsatz({ netto: 5_000, steuer: 1_000 }),
      umsatz({ satz: 550, netto: 1_000, steuer: 55 }),
      umsatz({ behandlung: "oss_digital", land: "AT" }),
      umsatz({ behandlung: "oss_dienst", land: "AT", netto: 100, steuer: 20 }),
      umsatz({ land: "IT", satz: 2200, netto: 100, steuer: 22 }),
      umsatz({ land: "IT", satz: 2200, netto: -100, steuer: -22 }),
    ]);
    expect(zeilen).toEqual([
      { satzart: 2, land: "AT", satz: 2000, typ: "STANDARD", netto: 10_100, steuer: 2_020 },
      { satzart: 3, land: "FR", satz: 2000, typ: "STANDARD", netto: 15_000, steuer: 3_000 },
      { satzart: 3, land: "FR", satz: 550, typ: "REDUCED", netto: 1_000, steuer: 55 },
    ]);
  });

  it("Was nach der Abgabe dazukommt oder wegfällt, wird zur Berichtigung mit bisheriger und richtiger Steuer", () => {
    const q3: OssGemeldet = {
      jahr: 2026,
      quartal: 3,
      zeilen: [
        { land: "FR", steuer: 3_000 },
        { land: "AT", steuer: 500 },
      ],
      berichtigungen: [],
    };
    const umsaetze = [
      umsatz({ steuer: 2_000 }),
      umsatz({ land: "AT", netto: 2_500, steuer: 500 }),
      umsatz({ land: "IT", satz: 2200, netto: 1_000, steuer: 220 }),
    ];
    const { berichtigungen, zuSpaet } = ossBerichtigungen(umsaetze, [q3], "2027-01-15");
    expect(berichtigungen).toEqual([
      { jahr: 2026, quartal: 3, land: "FR", bisher: 3_000, berichtigt: 2_000 },
      { jahr: 2026, quartal: 3, land: "IT", bisher: 0, berichtigt: 220 },
    ]);
    expect(zuSpaet).toEqual([]);
    // Mit der nächsten Erklärung gemeldet, ist nichts mehr zu berichtigen
    const q4: OssGemeldet = { jahr: 2026, quartal: 4, zeilen: [], berichtigungen };
    expect(ossErklaert([q4, q3]).get("2026-Q3")).toEqual({ FR: 2_000, AT: 500, IT: 220 });
    expect(ossBerichtigungen(umsaetze, [q3, q4], "2027-01-15").berichtigungen).toEqual([]);
    expect(ossBerichtigungen(umsaetze, [q3], "2029-11-01")).toMatchObject({ berichtigungen: [], zuSpaet: [{ land: "FR" }, { land: "IT" }] });
  });

  it("Das Guthaben eines Landes mindert die Zahlung an ein anderes nicht", () => {
    const zeilen = [
      { land: "AT", steuer: 1_000 },
      { land: "FR", steuer: 200 },
    ];
    const berichtigungen = [{ jahr: 2026, quartal: 2, land: "FR", bisher: 900, berichtigt: 400 }];
    expect(ossZahlung(zeilen, berichtigungen)).toEqual({ betrag: 1_000, erstattungen: [{ land: "FR", betrag: 300 }] });
  });

  it("Eine negative Summe lehnt das Portal ab", () => {
    expect(ossZeilenProbleme(ossZeilen([umsatz({ netto: -100, steuer: -20 })]))[0]).toContain("nicht positiv");
    expect(ossZeilenProbleme(ossZeilen([umsatz({})]))).toEqual([]);
  });

  describe("Viele kleine Verkäufe: 1.500 zu 9,99 € in die Niederlande", () => {
    // 21 % aus 9,99 € sind 1,7338 €, einzeln gerundet 1,73 €
    const verkaeufe = (ausBrutto?: boolean) =>
      Array.from({ length: 1500 }, () => umsatz({ land: "NL", satz: 2100, netto: 826, steuer: 173, ...(ausBrutto ? { ausBrutto } : {}) }));
    const nl = { satzart: 3, land: "NL", satz: 2100, typ: "STANDARD" };

    it("Ohne Rechnung steckt die Steuer in der Summe", () => {
      expect(ossZeilen(verkaeufe(true))).toEqual([{ ...nl, netto: 1_238_430, steuer: 260_070 }]);
      expect(ossRundungen(verkaeufe(true))).toEqual([]);
      // Eine Erstattung und Rechnungen in derselben Zeile zählen mit
      const gemischt = [...verkaeufe(true), umsatz({ land: "NL", satz: 2100, netto: -826, steuer: -173, ausBrutto: true })];
      expect(ossZeilen([...gemischt, umsatz({ land: "NL", satz: 2100, netto: 10_000, steuer: 2_100 })])).toEqual([
        { ...nl, netto: 1_237_604 + 10_000, steuer: 259_897 + 2_100 },
      ]);
    });

    it("Mit Rechnungen steht in der Erklärung nie weniger Steuer als in ihnen, und der Hinweis nennt den Betrag", () => {
      expect(ossZeilen(verkaeufe())).toEqual([{ ...nl, netto: 1_239_000, steuer: 260_190 }]);
      expect(ossRundungen(verkaeufe())).toEqual([expect.stringMatching(/^Niederlande 21 %: .*Trag als Steuer 2\.601,90\u00a0€ ein statt 2\.595,00\u00a0€/)]);
      const aufgerundet = [umsatz({ steuer: 2_501 })];
      expect(ossZeilen(aufgerundet)).toMatchObject([{ netto: 12_505, steuer: 2_501 }]);
      expect(ossRundungen(aufgerundet)[0]).toContain("Netto 125,05");
      expect(ossZeilen([umsatz({ steuer: 2_500 })])).toMatchObject([{ netto: 10_000, steuer: 2_500 }]);
    });

    it("Die gerundete Zeile ist keine Berichtigung", () => {
      const meldung = { jahr: 2026, quartal: 3, zeilen: ossZeilen(verkaeufe()), berichtigungen: [] };
      expect(ossBerichtigungen(verkaeufe(), [meldung], "2026-12-29").berichtigungen).toEqual([]);
    });
  });

  it("Schreibt die Importdatei des Portals, Griechenland als EL", () => {
    const zeilen = ossZeilen([
      umsatz({ land: "GR", satz: 2400, netto: 12_345, steuer: 2_963 }),
      umsatz({ behandlung: "oss_digital", satz: 550, netto: 1_000, steuer: 55 }),
    ]);
    expect(ossImportdatei(zeilen, [{ jahr: 2026, quartal: 1, land: "AT", bisher: 5_005, berichtigt: 0 }])).toBe(
      ["#v2.0", "1,AT", "1,EL", "1,FR", "2,FR,REDUCED,5.50,10.00,0.55", "3,EL,STANDARD,24.00,123.45,29.63", "6,AT,2026,1,50.05,0.00", ""].join("\n"),
    );
    expect(ossImportdatei([], [])).toBeNull();
  });
});
