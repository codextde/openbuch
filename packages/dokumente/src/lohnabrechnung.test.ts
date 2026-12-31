import { lohnabrechnung, type LohnabrechnungEingabe, LOHNARTEN, type LohnartKey, lohnkonto, lohnposten, type LohnStammdaten } from "@haben/core";
import { describe, expect, it } from "vitest";
import { buildLohnabrechnungPdf, type LohnabrechnungDocument, lohnabrechnungPdfData } from "./lohnabrechnung.ts";
import { buildLohnkontoPdf, lohnkontoPdfData } from "./lohnkonto.ts";
import { BEISPIEL_PNG } from "./layout-beispiele.ts";
import { draftLayers, lesbar } from "./test-pdf.ts";

const GGF: LohnStammdaten = {
  art: "ggf",
  monatsgehalt: 6000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 500,
  konfession: "ev",
  kv: { art: "privat", basisbeitrag: 600_00, arbeitgeberzuschuss: 0 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

const posten = (key: LohnartKey, betrag: number, menge: number | null = null, satz: number | null = null) => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag, menge, satz }, null);
  if (!p.ok) throw new Error(p.meldung);
  return p.posten;
};

function dokument(
  stammdaten: LohnStammdaten,
  mehr: Partial<LohnabrechnungDocument> = {},
  bezuege: Partial<LohnabrechnungEingabe> = {},
): LohnabrechnungDocument {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, stammdaten, bundesland: "HB", ...bezuege });
  if (!r.ok) throw new Error(r.meldung);
  return {
    arbeitgeber: { name: "Nordlicht Software GmbH", strasse: "Hafenallee 3", plz: "28217", ort: "Bremen" },
    arbeitnehmer: {
      vorname: "Erika",
      nachname: "Muster",
      strasse: "Lindenweg 1",
      plz: "28195",
      ort: "Bremen",
      geburtsdatum: "1980-04-12",
      personalnummer: 1,
      steuerId: "86095742719",
      svNummer: "",
      iban: "DE89370400440532013000",
    },
    jahr: 2026,
    monat: 10,
    zahltag: "2026-10-28",
    ausgestellt: "2026-10-27",
    eintritt: stammdaten.eintritt,
    austritt: null,
    steuertage: r.steuertage,
    svTage: r.svTage,
    beschaeftigung: "Gesellschafter-Geschäftsführer ohne SV-Pflicht",
    steuer: {
      steuerklasse: 1,
      faktor: 1000,
      kinderfreibetraege: stammdaten.kinderfreibetraege,
      konfession: stammdaten.konfession ? "evangelisch" : null,
      freibetrag: 0,
      hinzurechnung: 0,
    },
    sv:
      stammdaten.art === "ggf"
        ? null
        : { personengruppe: "109", beitragsgruppen: "6500", einzugsstelle: "Minijob-Zentrale", pflegeKennziffer: "–", uebergangsbereich: false },
    bestandteile: r.bestandteile,
    betraege: { ...r, zuschuss: 0 },
    entwurf: false,
    gegenpruefen: false,
    ...mehr,
  };
}

describe("Entgeltabrechnung als PDF (§ 108 GewO, EntgBV)", () => {
  it("ist als Bescheinigung nach § 108 Abs. 3 Satz 1 GewO gekennzeichnet (§ 1 Abs. 4 EntgBV)", () => {
    const data = lohnabrechnungPdfData(dokument(GGF));
    expect(data.kennzeichnung).toBe("Bescheinigung nach § 108 Absatz 3 Satz 1 der Gewerbeordnung");
    expect(data.title).toBe("Entgeltabrechnung Oktober 2026");
    expect(data.entwurf).toBeNull();
  });

  it("nennt Arbeitgeber, Beschäftigten mit Geburtsdatum, Beginn, Zeitraum, Steuer- und SV-Tage (§ 1 Abs. 1 Nr. 1 bis 6 EntgBV)", () => {
    const data = lohnabrechnungPdfData(dokument(GGF));
    expect(data.person).toEqual(
      expect.arrayContaining([
        { label: "Arbeitgeber", value: "Nordlicht Software GmbH, Hafenallee 3, 28217 Bremen" },
        { label: "Beschäftigte(r)", value: "Erika Muster, Lindenweg 1, 28195 Bremen" },
        { label: "Geburtsdatum", value: "12.04.1980" },
        { label: "Beschäftigt seit", value: "01.01.2024" },
        { label: "Steuertage, SV-Tage", value: "30, 0" },
      ]),
    );
    expect(data.meta).toContainEqual({ label: "Abrechnungszeitraum", value: "01.10.2026 – 31.10.2026" });
  });

  it("nennt Steuerklasse, Kinderfreibeträge, Kirchensteuermerkmal und Steuer-ID (§ 1 Abs. 1 Nr. 7 EntgBV)", () => {
    expect(lohnabrechnungPdfData(dokument(GGF)).steuer).toEqual([
      { label: "Steuer-ID", value: "86095742719" },
      { label: "Steuerklasse", value: "I" },
      { label: "Kinderfreibeträge", value: "0,5" },
      { label: "Kirchensteuermerkmal", value: "evangelisch" },
      { label: "Freibetrag, Hinzurechnungsbetrag", value: "keine" },
    ]);
    const d = dokument(GGF);
    expect(lohnabrechnungPdfData({ ...d, steuer: { ...d.steuer, freibetrag: 120_00 } }).steuer.at(-1)?.value).toMatch(/^120,00\s€, 0,00\s€ im Monat$/);
  });

  it("Bezüge mit Art und Wirkung auf die Bruttoentgelte, Abzüge, Netto und Auszahlung (§ 1 Abs. 2 EntgBV)", () => {
    const data = lohnabrechnungPdfData(dokument(GGF));
    expect(data.bezuege).toEqual([{ label: "Geschäftsführergehalt", art: "laufend", steuer: "ja", sv: "nein", gesamt: "ja", value: "6.000,00 €" }]);
    expect(data.brutto.at(-1)).toEqual({ label: "Gesamtbrutto", value: "6.000,00 €" });
    expect(data.abzuege.map((z) => z.label)).toEqual(["Lohnsteuer", "Solidaritätszuschlag", "Kirchensteuer"]);
    expect(data.sv).toEqual([{ label: "Sozialversicherung", value: "keine Beiträge (Gesellschafter-Geschäftsführer ohne Versicherungspflicht)" }]);
    expect(data.auszahlung.label).toBe("Auszahlungsbetrag");
  });

  it("Minijob: pauschal besteuert, Abzug nur der RV-Anteil, Abgaben des Arbeitgebers zur Information", () => {
    const data = lohnabrechnungPdfData(
      dokument({ ...GGF, art: "minijob", monatsgehalt: 603_00, konfession: null, kv: { art: "gesetzlich", zusatzbeitrag: 0 } }),
    );
    expect(data.bezuege[0]).toMatchObject({ steuer: "pauschal", sv: "ja" });
    expect(data.abzuege).toEqual([{ label: "Rentenversicherung", value: "-21,71 €" }]);
    expect(data.brutto).toContainEqual({ label: "Pauschal besteuerte Bezüge (§ 40a EStG)", value: "603,00 €" });
    expect(data.arbeitgeber).toContainEqual({ label: "Pauschsteuer (§ 40a Abs. 2 EStG)", value: "12,06 €" });
  });

  it("druckt die Notiz an die Person unter dem Auszahlungsbetrag", async () => {
    expect(lohnabrechnungPdfData(dokument(GGF)).notiz).toBeNull();
    const mit = { ...dokument(GGF), notiz: "Danke für deinen Einsatz im Oktober!" };
    expect(lohnabrechnungPdfData(mit).notiz).toBe("Danke für deinen Einsatz im Oktober!");
    expect(new TextDecoder().decode((await buildLohnabrechnungPdf(mit)).subarray(0, 5))).toBe("%PDF-");
  });

  it("Dienstwagen: Bezug im Gesamtbrutto, nach dem Netto abgezogen, weil er nicht ausgezahlt wird (§ 1 Abs. 2 Nr. 1, 6 und 7 EntgBV, #2293)", async () => {
    const d = dokument({ ...GGF, dienstwagen: { listenpreis: 42_000_00, antrieb: "verbrenner", entfernungKm: 15, ab: "2026-01-01", bis: null } });
    const data = lohnabrechnungPdfData(d);
    expect(data.bezuege.map((b) => [b.label, b.gesamt, b.value])).toEqual([
      ["Geschäftsführergehalt", "ja", "6.000,00 €"],
      ["Dienstwagen, private Nutzung (1 %)", "ja", "420,00 €"],
      ["Dienstwagen, Fahrten zur ersten Tätigkeitsstätte (0,03 % je km, 15 km)", "ja", "189,00 €"],
    ]);
    expect(data.brutto.at(-1)).toEqual({ label: "Gesamtbrutto", value: "6.609,00 €" });
    expect(data.nachNetto).toEqual([{ label: "Sachbezüge, nicht ausgezahlt", value: "-609,00 €" }]);
    // Der Auszahlungsbetrag ist der Saldo aus Netto und dem Abzug (Nr. 7); einen Zuschuss gibt es hier nicht
    expect(data.zuschuss).toBeNull();
    expect(d.betraege.auszahlung).toBe(d.betraege.netto - 609_00);
    expect(
      Buffer.from(await buildLohnabrechnungPdf(d))
        .toString("latin1")
        .slice(0, 5),
    ).toBe("%PDF-");
    expect(lohnabrechnungPdfData(dokument(GGF)).nachNetto).toEqual([]);
  });

  it("nennt Bezüge und Abzüge einer Einmalzahlung getrennt vom laufenden Lohn (§ 1 Abs. 2 Nr. 2 und 3 EntgBV)", async () => {
    const angestellt: LohnStammdaten = {
      ...GGF,
      art: "beschaeftigt",
      monatsgehalt: 3000_00,
      konfession: null,
      kv: { art: "gesetzlich", zusatzbeitrag: 290 },
      umlagen: { u1: 160, u2: 44 },
    };
    const sv = { personengruppe: "101", beitragsgruppen: "1111", einzugsstelle: "TK", pflegeKennziffer: "–", uebergangsbereich: false };
    const jahresstand = {
      svTage: 270,
      arbeitslohn: 27_000_00,
      freibetrag: 0,
      hinzurechnung: 0,
      beitragspflichtig: { kv: 27_000_00, pv: 27_000_00, rvAv: 27_000_00 },
      einmalig: 0,
    };
    const mit = dokument(angestellt, { sv }, { posten: [posten("urlaubsgeld", 1500_00)], jahresstand });
    const data = lohnabrechnungPdfData(mit);
    const ohne = lohnabrechnungPdfData(dokument(angestellt, { sv }));
    expect(data.bezuege[1]).toMatchObject({ label: "Urlaubsgeld", art: "einmalig" });
    expect(data.brutto.map((z) => z.value.replace(/\s€$/, ""))).toEqual(["3.000,00", "1.500,00", "3.000,00", "1.500,00", "4.500,00"]);
    expect(data.abzuege).toEqual(ohne.abzuege);
    expect(data.abzuegeEinmalig.map((z) => z.label)).toEqual([
      "Lohnsteuer",
      "Solidaritätszuschlag",
      "Kirchensteuer",
      "Krankenversicherung",
      "Pflegeversicherung",
      "Rentenversicherung",
      "Arbeitslosenversicherung",
    ]);
    // Rentenversicherung 9,3 % aus 1.500 €
    expect(data.abzuegeEinmalig[5]!.value).toMatch(/^-139,50\s€$/);
    expect(ohne.abzuegeEinmalig).toEqual([]);
    expect(
      Buffer.from(await buildLohnabrechnungPdf(mit))
        .toString("latin1")
        .slice(0, 5),
    ).toBe("%PDF-");
  });

  it("zeigt Stunden mit Satz, Sachbezüge und was nach dem Netto kommt", async () => {
    const d = dokument(
      GGF,
      {},
      { posten: [posten("ueberstunden", 0, 10_50, 40_00), posten("sachbezug", 80_00), posten("vorschuss", 500_00), posten("nettoabzug", 30_00)] },
    );
    const data = lohnabrechnungPdfData(d);
    expect(data.bezuege.map((b) => b.label.replaceAll("\u00a0", " "))).toEqual([
      "Geschäftsführergehalt",
      "Überstunden (10,50 Std. × 40,00 €)",
      "Sachbezug, steuerpflichtig",
    ]);
    expect(data.nachNetto.map((z) => [z.label, z.value.replace(/\s€$/, "")])).toEqual([
      ["Sachbezüge, nicht ausgezahlt", "-80,00"],
      ["Vorschuss auszahlen", "500,00"],
      ["Sonstiger Abzug vom Netto", "-30,00"],
    ]);
    expect(
      Buffer.from(await buildLohnabrechnungPdf(d))
        .toString("latin1")
        .slice(0, 5),
    ).toBe("%PDF-");
  });

  const BESCHAEFTIGT: LohnStammdaten = {
    ...GGF,
    art: "beschaeftigt",
    monatsgehalt: 3000_00,
    kv: { art: "gesetzlich", zusatzbeitrag: 290 },
    umlagen: { u1: 160, u2: 44 },
  };

  it("trennt die Aktivrente vom steuerpflichtigen Lohn (§ 3 Nr. 21 EStG)", () => {
    const versicherung = { personengruppe: "119", kv: "ermaessigt", rv: "arbeitgeber", av: "arbeitgeber" } as const;
    const data = lohnabrechnungPdfData(dokument({ ...BESCHAEFTIGT, versicherung }, {}, { geburtsdatum: "1958-04-15" }));
    const zeile = (label: string) => data.brutto.find((z) => z.label.startsWith(label))?.value.replaceAll("\u00a0", " ");
    expect([zeile("Steuerpflichtiger Arbeitslohn, laufend"), zeile("Steuerfrei als Aktivrente")]).toEqual(["1.000,00 €", "2.000,00 €"]);
    expect(data.bezuege[0]).toMatchObject({ steuer: "teilweise", sv: "ja" });
  });

  it("nennt Zuschuss und Überweisung an ein Versorgungswerk nach dem Netto", () => {
    const versicherung = { personengruppe: "101", kv: "voll", rv: "befreit", av: "voll" } as const;
    const d = dokument({ ...BESCHAEFTIGT, versicherung, versorgungswerk: { name: "Ärzteversorgung", firmenzahler: true } });
    const data = lohnabrechnungPdfData({ ...d, betraege: { ...d.betraege, zuschuss: 279_00 } });
    expect(data.nachNetto.map((z) => [z.label, z.value.replaceAll("\u00a0", " ")])).toEqual([
      ["Zuschuss zum Versorgungswerk (§ 172a SGB VI)", "279,00 €"],
      ["Beitrag an Ärzteversorgung", "-558,00 €"],
    ]);
    expect(data.zuschuss).toBeNull();
  });

  it("kennzeichnet Entwürfe, in Stufe C zum Gegenprüfen", () => {
    expect(lohnabrechnungPdfData(dokument(GGF, { entwurf: true })).entwurf).toBe("Entwurf – nicht festgeschrieben");
    expect(lohnabrechnungPdfData(dokument(GGF, { entwurf: true, gegenpruefen: true })).entwurf).toMatch(/gegenprüfen/);
  });

  it("erzeugt ein PDF/A-3b, auch als Entwurf", async () => {
    for (const entwurf of [false, true]) {
      const text = Buffer.from(await buildLohnabrechnungPdf(dokument(GGF, { entwurf }))).toString("latin1");
      expect(text.slice(0, 5)).toBe("%PDF-");
      expect(text).toContain("<pdfaid:part>3</pdfaid:part>");
    }
  });

  it("der Entwurf trägt den Vermerk wie Rechnungsentwürfe über dem Inhalt, die festgeschriebene Abrechnung keinen", async () => {
    expect((await draftLayers(await buildLohnabrechnungPdf(dokument(GGF, { entwurf: true })))).every((l) => l.marked && l.overContent)).toBe(true);
    expect((await draftLayers(await buildLohnabrechnungPdf(dokument(GGF, { entwurf: false })))).some((l) => l.marked)).toBe(false);
  });

  it("Titel als Überschrift H1 und im Fenster, das Logo mit dem Namen des Arbeitgebers als Alternativtext (#2399, #2497)", async () => {
    const d = { ...dokument(GGF), logo: { data: BEISPIEL_PNG, format: "png" as const } };
    const data = lohnabrechnungPdfData(d);
    expect(await lesbar(await buildLohnabrechnungPdf(d))).toEqual({ h1: [data.title], bilder: [data.author], fenstertitel: true });
  });
});

describe("Lohnkonto als PDF", () => {
  const konto = lohnkonto(
    2026,
    {
      vorname: "Erika",
      nachname: "Muster",
      geburtsdatum: "1980-04-12",
      anschrift: ["Lindenweg 1", "28195 Bremen"],
      steuerId: "86095742719",
      personalnummer: "1",
      eintritt: "2024-01-01",
      austritt: null,
      merkmale: "Steuerklasse I, Kinderfreibeträge 0,5, evangelisch",
      sozialversicherung: "Gesellschafter-Geschäftsführer ohne SV-Pflicht",
    },
    [
      {
        zahltag: "2026-10-28",
        monat: 10,
        storno: false,
        merkmale: "StKl I, Kfb 0,5, ev",
        brutto: 6000_00,
        sachbezug: 0,
        steuerBrutto: 6000_00,
        steuerfrei: 0,
        pauschalBrutto: 0,
        lohnsteuer: 1200_00,
        soli: 0,
        kirchensteuer: 100_00,
        pauschsteuer: 0,
        svArbeitnehmer: 0,
        svArbeitgeber: 0,
        netto: 4700_00,
      },
    ],
  );
  const doc = { lohnkonto: konto, arbeitgeber: { name: "Nordlicht Software GmbH", strasse: "Hafenallee 3", plz: "28217", ort: "Bremen" }, heute: "2026-11-05" };

  it("Zeilen und Summe formatiert, Aufbewahrung nach § 41 Abs. 1 Satz 9 EStG", () => {
    const data = lohnkontoPdfData(doc);
    expect(data.zeilen[0]?.slice(0, 5)).toEqual(["28.10.2026", "10/2026", "Abrechnung", "StKl I, Kfb 0,5, ev", "6.000,00"]);
    expect(data.summe.at(-1)).toBe("4.700,00");
    expect(data.hinweise.at(-1)).toMatch(/^Aufbewahren bis 31\.12\.2032/);
  });

  it("erzeugt ein PDF/A-3b", async () => {
    expect(
      Buffer.from(await buildLohnkontoPdf(doc))
        .toString("latin1")
        .slice(0, 5),
    ).toBe("%PDF-");
  });

  it("kein Spaltenkopf ist je Zeile länger als elf Zeichen: bei 16 Spalten bleibt sonst für die Merkmale keine Breite (#2293)", () => {
    // Die Betragsspalten sind so breit wie ihr längster Inhalt, einzeilig wäre das der Kopf („Pauschal versteuert“).
    // Elf Zeichen sind „Dienstwagen“ und etwa so breit wie ein sechsstelliger Betrag in der Summe
    const zeilen = lohnkontoPdfData(doc).spalten.flatMap((s) => s.split("\n"));
    expect(zeilen.filter((s) => s.length > 11)).toEqual([]);
  });

  it("Sachbezüge in eigener Spalte neben dem Brutto, beim Dienstwagen mit Hinweis zu Zeitraum, Wert und Entgelt (§ 4 Abs. 2 Nr. 3 LStDV, #2293)", async () => {
    const ohne = lohnkontoPdfData(doc);
    expect(ohne.spalten.slice(4, 6)).toEqual(["Brutto", "davon\nSachbezug"]);
    expect(ohne.zeilen[0]?.slice(4, 6)).toEqual(["6.000,00", "0,00"]);
    expect(ohne.hinweise.join(" ")).not.toContain("Sachbezug Dienstwagen:");
    const zeile = { ...konto.zeilen[0]!, brutto: 6609_00, sachbezug: 609_00, dienstwagen: true, steuerBrutto: 6609_00 };
    const mit = lohnkontoPdfData({ ...doc, lohnkonto: lohnkonto(2026, konto.mitarbeiter, [zeile]) });
    expect(mit.zeilen[0]?.slice(4, 6)).toEqual(["6.609,00", "609,00"]);
    expect(mit.summe.slice(4, 6)).toEqual(["6.609,00", "609,00"]);
    expect(mit.zeilen[0]).toHaveLength(mit.spalten.length);
    expect(mit.summe).toHaveLength(mit.spalten.length);
    expect(mit.hinweise).toContain(
      "Sachbezug Dienstwagen: laufend je Lohnzahlungszeitraum, Wert nach § 8 Abs. 2 Sätze 2 und 3 EStG, ohne Nutzungsentgelt des Arbeitnehmers.",
    );
    expect(
      Buffer.from(await buildLohnkontoPdf({ ...doc, lohnkonto: lohnkonto(2026, konto.mitarbeiter, [zeile]) }))
        .toString("latin1")
        .slice(0, 5),
    ).toBe("%PDF-");
  });

  it("Titel und Untertitel aus einer Zeile zusammen als Überschrift H1, der Titel im Fenster (#2399, #2497)", async () => {
    const { title, untertitel } = lohnkontoPdfData(doc);
    const { h1, fenstertitel } = await lesbar(await buildLohnkontoPdf(doc));
    expect(fenstertitel).toBe(true);
    expect(h1.map((text) => text.replace(/\s+/g, " "))).toEqual([`${title} ${untertitel}`]);
  });
});
