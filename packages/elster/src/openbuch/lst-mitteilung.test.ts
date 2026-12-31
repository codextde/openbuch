import type { LstbWerte } from "@haben/core";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkXml } from "../fake-client.ts";
import { lstbOhneSchnittstelle } from "../lstb.ts";
import { LSTB_BASIS, LSTB_STORNO, LSTB_WERTE } from "../lstb.testdaten.ts";
import { gegenXsd } from "../schema-test.ts";
import { datenartVersionFromXml, hasTestmerker } from "../xml.ts";
import { lohnsteuerbescheinigungStornoXml, lohnsteuerbescheinigungXml } from "./lst-mitteilung.ts";

/**
 * Lohnsteuerbescheinigung ab 2026 als LSTMitteilung. Aufbau und Prüfungen nach den Schnittstellenbeschreibungen „KM7 LST“ Version 2
 * und 3 auf esteuer.de. Mit KMV_SCHEMA, dem Verzeichnis mit den beiden entpackten Schema-Paketen von dort, prüft der Validator des JDK:
 *   KMV_SCHEMA=… bunx vitest run packages/elster/src/openbuch/lst-mitteilung.test.ts
 */

const nutzdaten = (xml: string) => xml.slice(xml.indexOf("<Nutzdaten>") + "<Nutzdaten>".length, xml.indexOf("</Nutzdaten>")).trim();
const schemaVon = (version: number, datei = "kmv000007.xsd") => join(process.env.KMV_SCHEMA ?? "", `KM7_LST_00000${version}_Schema`, datei);
const mitSchema = Boolean(process.env.KMV_SCHEMA) && [2, 3].every((v) => existsSync(schemaVon(v)));

const werte = (jahr: number, mehr: Partial<LstbWerte> = {}): LstbWerte => ({
  ...LSTB_WERTE,
  jahr,
  von: `${jahr}-01-01`,
  bis: `${jahr}-12-31`,
  merkmale: [
    { gueltigAb: `${jahr}-01-01`, steuerklasse: 1, faktor: 1000, kinderfreibetraege: 0, konfession: "ev" },
    { gueltigAb: `${jahr}-07-01`, steuerklasse: 3, faktor: 1000, kinderfreibetraege: 1500, konfession: "rk", freibetragJahr: 1_200_00 },
  ],
  ...mehr,
});
const neu = (w: LstbWerte) => lohnsteuerbescheinigungXml({ ...LSTB_BASIS, werte: w });

/** Alle Zeilen, die OpenBuch füllen kann */
const alles = (jahr: number): LstbWerte =>
  werte(jahr, {
    unterbrechungen: 1,
    grenzgaengerFr: "FR1",
    mehrjaehrig: 1_000_00,
    weitere: { 15: 300_00, "15a": 200_00, "16a": 100_00, "16b": 90_00, 17: 80_00, 18: 70_00, 20: 60_00, 21: 50_00 },
    aktivrente: 4_000_00,
    ...(jahr >= 2027 ? { aktivrenteMonate: { 11: 2_000_00, 12: 2_000_00 } } : {}),
    ...{ werkArbeitgeber: 10_00, werkArbeitnehmer: 11_00, zuschussGkv: 12_00, zuschussPkv: 13_00, zuschussPv: 14_00 },
    pkvBasis: { letzterMonat: 500_00, jahr: 5_700_00 },
    pkvZuschussbeitrag: 700_00,
    pkvVerlauf: [
      { gueltigAb: `${jahr}-01-01`, basisbeitrag: 450_00, zuschussbeitrag: 650_00 },
      { gueltigAb: `${jahr}-07-01`, basisbeitrag: 500_00, zuschussbeitrag: 700_00 },
      { gueltigAb: `${jahr}-10-01`, basisbeitrag: 0, zuschussbeitrag: 700_00 },
    ],
  });

describe("Lohnsteuerbescheinigung ab 2026 (ElsterKMV, LSTMitteilung)", () => {
  it("Umschlag: an die Clearingstelle, Land im NutzdatenHeader, Testmerker 240000000 (ERiC-Handbuch, Kap. 9.8.1)", () => {
    const xml = neu(werte(2026));
    expect(xml).toContain("<Verfahren>ElsterKMV</Verfahren>");
    expect(xml).toContain("<DatenArt>LSTMitteilung</DatenArt>");
    expect(xml).toContain("<Testmerker>240000000</Testmerker>");
    expect(xml).toContain(`<Empfaenger id="L"><Ziel>CS</Ziel></Empfaenger>`);
    expect(xml).toContain(`<Empfaenger id="L">HB</Empfaenger>`);
    expect(datenartVersionFromXml(xml)).toBe("ElsterKMV");
    expect(checkXml(xml)).toBeUndefined();
    expect(hasTestmerker(lohnsteuerbescheinigungXml({ ...LSTB_BASIS, werte: werte(2026), test: false }))).toBe(false);
  });

  it("2026: Aufbau wie im Beispiel LST-V2-Mitteilung_001_Neu.xml", () => {
    expect(nutzdaten(neu(werte(2026)))).toBe(
      [
        `<Kontrollmitteilung xmlns="http://finkonsens.de/rms/kmv/km/v7" version="7"><Anweisung art="Neu"><KmId>${LSTB_BASIS.anweisung.kmId}</KmId></Anweisung>`,
        `<Verfasser xmlns="http://finkonsens.de/rms/kmv/base/v7"><Name>Nordlicht Software GmbH</Name><VerfasserAdresse><StrAdresse><Hausnummer>3</Hausnummer>`,
        `<Ort>Bremen</Ort><Str>Hafenallee</Str><PLZ>28217</PLZ></StrAdresse></VerfasserAdresse><Ordnungsbegriff art="StNr">2475081508152</Ordnungsbegriff>`,
        `<VerfasserInfo typ="FANr">2475</VerfasserInfo><VerfasserInfo typ="FAName">Finanzamt Bremen</VerfasserInfo></Verfasser>`,
        `<BetroffenerFall xmlns="http://finkonsens.de/rms/kmv/base/v7"><Zeitraum von="20260101" bis="20261231"/><Steuerfall><Ordnungsbegriff art="AgOb">7</Ordnungsbegriff>`,
        `<BetroffenePerson><NatPers idNr="86095742719"><Name>Beispiel</Name><Vorname>Max</Vorname><Geburtsdaten gebDat="19850327"/></NatPers>`,
        `<Adresse><StrAdresse><Hausnummer>1</Hausnummer><HNrZusatz>a</HNrZusatz><Ort>Bremen</Ort><Str>Lindenweg</Str><PLZ>28195</PLZ></StrAdresse></Adresse></BetroffenePerson></Steuerfall></BetroffenerFall>`,
        `<LST xmlns="http://finkonsens.de/rms/kmv/lst/v2" version="2"><Besteuerungsgrundlage><BruttoArbLohn>48000.00</BruttoArbLohn><LSteuer>5412.00</LSteuer><Soli>0.00</Soli>`,
        `<ArbnKiSteuer>487.08</ArbnKiSteuer><ArbgAnteilRenVers>4464.00</ArbgAnteilRenVers><ArbnAnteilRenVers>4464.00</ArbnAnteilRenVers><ArbnAnteilKrankVers>4248.00</ArbnAnteilKrankVers>`,
        `<ArbnAnteilPflegVers>864.00</ArbnAnteilPflegVers><ArbnAnteilArblVers>624.00</ArbnAnteilArblVers></Besteuerungsgrundlage>`,
        `<Besteuerungsmerkmale><ELStAM gueltig_ab="2026-01-01"><Steuerklasse>1</Steuerklasse><Kirchensteuerabzug konfession="ev"/></ELStAM>`,
        `<ELStAM gueltig_ab="2026-07-01"><Steuerklasse>3</Steuerklasse><Kinder>1.5</Kinder><Kirchensteuerabzug konfession="rk"/><Steuerfreibetrag jahr="1200"/></ELStAM>`,
        `</Besteuerungsmerkmale></LST></Kontrollmitteilung>`,
      ].join(""),
    );
  });

  it("Aktivrente: 2026 als benannter Wert, 2027 mit den Monaten, deren Summe stimmen muss (Prüfung 240851055)", () => {
    expect(neu(alles(2026))).toContain(`<Grossbuchstaben>FR1</Grossbuchstaben><Wert name="SteuerfreibetragAktivrente">4000.00</Wert></Besteuerungsgrundlage>`);
    expect(neu(alles(2027))).toContain(
      "<StFreiArbLohnATE>90.00</StFreiArbLohnATE><Aktivrente><FreibetragAktivrenteGesamt>4000.00</FreibetragAktivrenteGesamt><FreibetragAktivrenteMonatlich><Nov>2000.00</Nov><Dez>2000.00</Dez></FreibetragAktivrenteMonatlich></Aktivrente>",
    );
    expect(() => neu({ ...alles(2027), aktivrenteMonate: { 11: 2_000_00 } })).toThrow(/Aktivrente je Monat/);
  });

  it("private Versicherung: ein ELStAM je Stand, auch wenn sich nur die Beiträge ändern (Abschnitt 3.2.5.1.1)", () => {
    const xml = neu(alles(2026));
    expect(xml).toContain(
      `<ELStAM gueltig_ab="2026-01-01"><Steuerklasse>1</Steuerklasse><Kirchensteuerabzug konfession="ev"/><BeitrPkv>650.00</BeitrPkv><BeitrPkvBasis>450.00</BeitrPkvBasis></ELStAM>`,
    );
    expect(xml.match(/<ELStAM /g)).toHaveLength(3);
    expect(xml).toMatch(/<ELStAM gueltig_ab="2026-10-01"><Steuerklasse>3<.*<BeitrPkv>700.00<\/BeitrPkv><\/ELStAM>/);
    const gleich = neu(werte(2026, { pkvBasis: { letzterMonat: 500_00, jahr: 6_000_00 } }));
    expect(gleich.match(/<BeitrPkvBasis>500.00<\/BeitrPkvBasis>/g)).toHaveLength(2);
  });

  it("Kirchensteuer steht mit Konfession auch bei 0 da, ohne Konfession nie (Prüfungen 240851021 und 240851022)", () => {
    expect(neu(werte(2026, { kirchensteuer: 0 }))).toContain("<ArbnKiSteuer>0.00</ArbnKiSteuer>");
    const ohne = werte(2026, { kirchensteuer: 0, merkmale: [{ ...LSTB_WERTE.merkmale[0]!, gueltigAb: "2026-01-01", konfession: null }] });
    expect(neu(ohne)).not.toContain("ArbnKiSteuer");
  });

  it("Kinderfreibeträge fehlen in Steuerklasse V und VI (Prüfung 240851018); ein Faktor nur in IV ohne Freibetrag (240851016, 240851017)", () => {
    const m = { gueltigAb: "2026-01-01", steuerklasse: 5, faktor: 1000, kinderfreibetraege: 1000, konfession: null };
    expect(neu(werte(2026, { merkmale: [m] }))).not.toContain("<Kinder>");
    expect(neu(werte(2026, { merkmale: [{ ...m, steuerklasse: 4, faktor: 912 }] }))).toContain(
      `<Steuerklasse faktor="0.912">4</Steuerklasse><Kinder>1.0</Kinder>`,
    );
    expect(() => neu(werte(2026, { merkmale: [{ ...m, faktor: 912 }] }))).toThrow(/Steuerklasse 4/);
    expect(() => neu(werte(2026, { merkmale: [{ ...m, freibetragJahr: 100_50 }] }))).toThrow(/vollen Euro/);
  });

  it("Korrektur und Storno verweisen auf die übermittelte Mitteilung", () => {
    const korrektur = { art: "Korrektur", kmId: "2027-LST-K-0002", refKmId: "2027-LST-N-0001", korrekturGrund: "Einfache Berichtigung" } as const;
    expect(lohnsteuerbescheinigungXml({ ...LSTB_BASIS, werte: werte(2027), anweisung: korrektur })).toContain(
      `<Anweisung art="Korrektur"><KmId>2027-LST-K-0002</KmId><RefKmId>2027-LST-N-0001</RefKmId><KorrekturGrund>Einfache Berichtigung</KorrekturGrund></Anweisung>`,
    );
    const storno = nutzdaten(lohnsteuerbescheinigungStornoXml({ ...LSTB_STORNO, jahr: 2026 }));
    expect(storno).toMatch(/^<KMStorno xmlns="http:\/\/finkonsens.de\/rms\/kmv\/storno\/v7" version="7" kmArt="LST"><Anweisung art="Storno">/);
    expect(storno).toContain(`<Zeitraum xmlns="http://finkonsens.de/rms/kmv/base/v7" von="20260101" bis="20261231"/></KMStorno>`);
  });

  it("bis 2025 bleibt es bei ElsterLohn, 2028 hat noch keine Beschreibung", () => {
    expect(datenartVersionFromXml(neu(LSTB_WERTE))).toBe("ElsterLohn");
    expect([2025, 2026, 2027].map(lstbOhneSchnittstelle)).toEqual([null, null, null]);
    expect(() => neu(werte(2028))).toThrow(/2028 kennt Haben noch nicht/);
  });

  it.skipIf(!mitSchema)("Neu, Korrektur und Storno sind gültig nach den Schemas von esteuer.de", () => {
    for (const jahr of [2026, 2027]) {
      const version = jahr === 2026 ? 2 : 3;
      const korrektur = { art: "Korrektur", kmId: `${jahr}-LST-K-0002`, refKmId: `${jahr}-LST-N-0001`, korrekturGrund: "Einfache Berichtigung" } as const;
      expect(gegenXsd(nutzdaten(neu(alles(jahr))), schemaVon(version))).toBe("");
      expect(gegenXsd(nutzdaten(lohnsteuerbescheinigungXml({ ...LSTB_BASIS, werte: werte(jahr), anweisung: korrektur })), schemaVon(version))).toBe("");
      expect(gegenXsd(nutzdaten(lohnsteuerbescheinigungStornoXml({ ...LSTB_STORNO, jahr })), schemaVon(version, "kmvstorno000007.xsd"))).toBe("");
    }
  });
});
