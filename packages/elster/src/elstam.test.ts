import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { elstamSimulation } from "./elstam-simulation.ts";
import { buildElstamXml, type ElstamAuftrag, parseAenderungsliste } from "./elstam.ts";
import { datenartVersionFromXml, hasTestmerker } from "./xml.ts";

/**
 * ELStAM-Nachrichten. Mit ELSTAM_XSD (Verzeichnis mit den Schemas des Verfahrens ElsterLohn2: ArbeitnehmerAnmeldenRequest-v2.xsd,
 * Aenderungsliste-v2.xsd und die eingebundenen) prüft xmllint die Nutzdaten und die simulierte Antwort dagegen.
 */
const xsd = process.env.ELSTAM_XSD;

const kopf = {
  steuernummer13: "5192070000196",
  datenlieferant: "Nordlicht Software GmbH, Hafenallee 3, 28217 Bremen",
  produktVersion: "0.1.0",
};
const person = { idnr: "01127645382", geburtsdatum: "1990-04-12", refDatum: "2026-03-01" };
const anmeldung: ElstamAuftrag = { ...person, art: "anmeldung", beschaeftigungsbeginn: "2026-03-01", hauptarbeitgeber: true };
const abmeldung: ElstamAuftrag = { ...person, art: "abmeldung", ende: "2026-08-31" };

const LISTE = `<?xml version="1.0" encoding="UTF-8"?>
<Aenderungsliste xmlns="http://finkonsens.de/lavendel/datenuebermittler/aenderungsliste/v2" xmlns:ct="http://finkonsens.de/lavendel/datenuebermittler/types/complex/v2"
  stnrDUe="5192070000196" transferTicket="00000000000000000000000000000000" nutzdatenTicket="1" art="MONATSLISTE" laufendeNummer="202607001" anzahlTeillisten="0" schemaversion="2">
  <Arbeitgeber stnrAG="5192070000196">
    <ct:Arbeitnehmer idnr="01127645382">
      <ct:ListeBasisELStAM>
        <ct:BasisELStAM gueltigAb="20260501">
          <ct:Steuerklasse nummer="4"/><ct:Kinderfreibetrag anzahl="0.5"/><ct:Kirchensteuer konfession="ev"/><ct:KirchensteuerPartner konfession="rk"/>
          <ct:Faktor wert="932"/><ct:Freibetrag jahr="0" monat="0" woche="0" tag="0"/>
        </ct:BasisELStAM>
        <ct:BasisELStAM gueltigAb="20260601">
          <ct:Steuerklasse nummer="3"/><ct:Kinderfreibetrag anzahl="1.0"/><ct:Kirchensteuer konfession="--"/>
          <ct:Faktor wert="0"/><ct:Freibetrag jahr="1400" monat="200" woche="46.70" tag="6.70"/>
        </ct:BasisELStAM>
      </ct:ListeBasisELStAM>
      <ct:ListeKVPV>
        <ct:KVPV Besteuerungszeitraum="2026">
          <ct:KVPVBeitraege gueltigAb="1" gueltigBis="12">
            <ct:KVZuschuss monatsBeitrag="612"/><ct:KVVorsorge monatsBeitrag="498"/><ct:PVZuschuss monatsBeitrag="58"/><ct:PVVorsorge monatsBeitrag="58"/>
          </ct:KVPVBeitraege>
        </ct:KVPV>
      </ct:ListeKVPV>
      <ct:AN-Verfahrenshinweis code="552020300" message="Geänderte ELStAM &amp; Beiträge" type="INFORMATION"/>
    </ct:Arbeitnehmer>
    <ct:AG-Verfahrenshinweis code="0" message="" type="INFORMATION"/>
  </Arbeitgeber>
</Aenderungsliste>`;

function pruefe(xml: string, schema: string) {
  const ordner = mkdtempSync(join(tmpdir(), "elstam-"));
  writeFileSync(join(ordner, "n.xml"), xml);
  execFileSync("xmllint", ["--nonet", "--noout", "--schema", join(xsd!, schema), join(ordner, "n.xml")], { stdio: "pipe" });
}
const nutzdaten = (xml: string) => /<Nutzdaten>([\s\S]*)<\/Nutzdaten>/.exec(xml)![1]!.trim();

describe("ELStAM", () => {
  it("meldet an und ab, ohne Auftrag zum Senden mit dem amtlichen Testmerker", () => {
    const an = buildElstamXml(kopf, anmeldung);
    expect(an).toContain(
      "<Verfahren>ElsterLohn2</Verfahren>\n<DatenArt>DUeAnmelden</DatenArt>\n<Vorgang>send-Auth</Vorgang>\n<Testmerker>700000001</Testmerker>",
    );
    expect(an).toContain('<Empfaenger id="L">CS</Empfaenger>');
    // Pflicht im TransferHeader, sonst erreicht die Nachricht die ELStAM nicht (Schnittstellenbeschreibung LAVENDEL 2.0.1)
    expect(an).toContain('<Empfaenger id="L"><Ziel>CS</Ziel></Empfaenger>');
    expect(datenartVersionFromXml(an)).toBe("DUeAnmelden_3");
    expect(nutzdaten(an)).toBe(
      '<ArbeitnehmerAnmeldenRequest xmlns="http://finkonsens.de/lavendel/datenuebermittler/arbeitnehmeranmeldenrequest/v2" stnrAG="5192070000196">\n' +
        '<ArbeitnehmerAn idnr="01127645382" gebdat="19900412" refDatumAG="20260301" beschaeftigungsbeginn="20260301" istHauptarbeitgeber="true"/>\n' +
        "</ArbeitnehmerAnmeldenRequest>",
    );
    const ab = buildElstamXml(kopf, abmeldung);
    expect(ab).toContain("<Testmerker>700000001</Testmerker>");
    expect(datenartVersionFromXml(ab)).toBe("DUeAbmelden_3");
    expect(nutzdaten(ab)).toContain('<ArbeitnehmerAb idnr="01127645382" gebdat="19900412" refDatumAG="20260301" abmeldeDatum="20260831"/>');
  });

  it("sendet echt nur mit eigener Hersteller-ID und ohne Testmerker", () => {
    const echt = buildElstamXml({ ...kopf, echt: true, herstellerId: "12345" }, anmeldung);
    expect(hasTestmerker(echt)).toBe(false);
    expect(echt).toContain("<HerstellerID>12345</HerstellerID>");
    expect(() => buildElstamXml({ ...kopf, echt: true }, anmeldung)).toThrow("eigene Hersteller-ID");
    expect(() => buildElstamXml({ ...kopf, echt: true, herstellerId: "74931" }, anmeldung)).toThrow("eigene Hersteller-ID");
  });

  it("nimmt einen gewünschten Freibetrag nur im Nebenarbeitsverhältnis, in vollen Euro", () => {
    expect(buildElstamXml(kopf, { ...anmeldung, hauptarbeitgeber: false, gewuenschterFreibetrag: 1200_50 })).toContain('gewuenschterFreibetrag="1201"');
    expect(() => buildElstamXml(kopf, { ...anmeldung, gewuenschterFreibetrag: 1200_00 })).toThrow("Nebenarbeitsverhältnis");
  });

  it("liest Merkmale, Beiträge und Hinweise einer Monatsliste", () => {
    const { art, personen } = parseAenderungsliste(LISTE);
    expect(art).toBe("MONATSLISTE");
    expect(personen).toHaveLength(1);
    const [p] = personen;
    expect(p!.merkmale).toEqual([
      expect.objectContaining({
        gueltigAb: "2026-05-01",
        steuerklasse: 4,
        faktor: 932,
        kinderfreibetraege: 500,
        konfession: "ev",
        konfessionPartner: "rk",
        freibetrag: 0,
      }),
      expect.objectContaining({
        gueltigAb: "2026-06-01",
        steuerklasse: 3,
        faktor: 1000,
        kinderfreibetraege: 1000,
        konfession: null,
        freibetrag: 200_00,
        freibetragJahr: 1400_00,
      }),
    ]);
    expect(p!.beitraege).toEqual([
      { gueltigAb: "2026-01", gueltigBis: "2026-12", kvZuschuss: 612_00, kvVorsorge: 498_00, pvZuschuss: 58_00, pvVorsorge: 58_00 },
    ]);
    expect(p!.hinweise).toEqual([{ code: "552020300", text: "Geänderte ELStAM & Beiträge", typ: "INFORMATION" }]);
    expect(() => parseAenderungsliste(LISTE.replace('nummer="4"', 'nummer="9"'))).toThrow("nummer");
    expect(() => parseAenderungsliste("<Elster/>")).toThrow("Änderungsliste");
  });

  it("die Simulation antwortet im Aufbau der Änderungsliste und nimmt keine Nachricht ohne Testmerker", () => {
    const antwort = parseAenderungsliste(elstamSimulation(buildElstamXml(kopf, anmeldung)));
    expect(antwort).toMatchObject({
      art: "ANMELDEBESTAETIGUNGSLISTE",
      personen: [{ idnr: "01127645382", merkmale: [{ gueltigAb: "2026-03-01", steuerklasse: 1 }] }],
    });
    const neben = parseAenderungsliste(elstamSimulation(buildElstamXml(kopf, { ...anmeldung, hauptarbeitgeber: false })));
    expect(neben.personen[0]!.merkmale[0]!.steuerklasse).toBe(6);
    expect(parseAenderungsliste(elstamSimulation(buildElstamXml(kopf, abmeldung))).personen[0]!.merkmale).toEqual([]);
    expect(() => elstamSimulation(buildElstamXml(kopf, anmeldung).replace("<Testmerker>700000001</Testmerker>", ""))).toThrow("Testmerker");
  });

  it.skipIf(!xsd)("entspricht den amtlichen Schemas", () => {
    pruefe(nutzdaten(buildElstamXml(kopf, anmeldung)), "ArbeitnehmerAnmeldenRequest-v2.xsd");
    pruefe(nutzdaten(buildElstamXml(kopf, abmeldung)), "ArbeitnehmerAbmeldenRequest-v2.xsd");
    pruefe(LISTE, "Aenderungsliste-v2.xsd");
    pruefe(elstamSimulation(buildElstamXml(kopf, anmeldung)), "Aenderungsliste-v2.xsd");
    pruefe(elstamSimulation(buildElstamXml(kopf, abmeldung)), "Aenderungsliste-v2.xsd");
  });
});
