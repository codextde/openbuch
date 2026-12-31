import { describe, expect, it } from "vitest";
import { encodeIso885915 } from "../iso8859-15.ts";
import { FakeElsterClient } from "../fake-client.ts";
import { parsePostfachAntwort } from "../postfach.ts";
import { datenartVersionFromXml } from "../xml.ts";
import { ANDERE_STEUERNUMMER, buildElstamAnfrageXml, eigeneListe, elstamListeLesen, elstamListeText, listenmonat } from "./elstam-abholen.ts";

const input = { datenlieferant: "Nordlicht Software GmbH", herstellerId: "74931", produktVersion: "0.1.0", test: true };

/** Aufbau nach dem Beispiel 1_b1_PostfachAnfrage_32_send_Auth_Response.xml der ERiC-Dokumentation 45.2.6.0 */
const antwort = (datenart: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Elster xmlns="http://www.elster.de/elsterxml/schema/v11"><DatenTeil><Nutzdatenblock><Nutzdaten>
<Datenabholung xmlns="http://finkonsens.de/elster/elsterdatenabholung/v3" version="32"><PostfachAnfrageAntwort einschraenkung="alle" max="1000">
<DatenartBereitstellung name="${datenart}" anzahltreffer="1"><Bereitstellungen>
<Bereitstellung id="be1237nw3vymf411strc2fk7rhakxdvf" bereitstellungsticket="et2501jbenyw7w6yw8c0tivbcj3rfvsd" groesse="900">
<MetaInformationen><Meta name="ag-steuernummer">5192070000196</Meta></MetaInformationen>
<Datenpaket><ReferenzId>32550000-0000-0000-0000-000000000000</ReferenzId><Encoding>UTF-8</Encoding><Groesse>1205</Groesse></Datenpaket>
</Bereitstellung></Bereitstellungen></DatenartBereitstellung>
</PostfachAnfrageAntwort></Datenabholung></Nutzdaten></Nutzdatenblock></DatenTeil></Elster>`;

const liste = (kodierung: string) => `<?xml version="1.0" encoding="${kodierung}"?>
<a:Aenderungsliste xmlns:a="http://finkonsens.de/lavendel/datenuebermittler/aenderungsliste/v2" xmlns:c="http://finkonsens.de/lavendel/datenuebermittler/types/complex/v2" stnrDUe="5192070000196" transferTicket="et1234" nutzdatenTicket="1" art="MONATSLISTE" laufendeNummer="202607002" anzahlTeillisten="2" schemaversion="2">
<a:Arbeitgeber stnrAG="5192070000196"><c:Arbeitnehmer idnr="01127645382" refDatumAG="20260615">
<c:AN-Verfahrenshinweis code="552020103" datum="20260615" message="Wechsel des Hauptarbeitgebers. Für später" type="INFORMATION"/>
<c:AN-Verfahrenshinweis code="552020204" datum="" message="ohne Datum" type="INFORMATION"/></c:Arbeitnehmer>
<c:AG-Verfahrenshinweis code="552010002" message="Besondere Hinweise" type="INFORMATION"/></a:Arbeitgeber></a:Aenderungsliste>`;

describe("ELStAM abholen", () => {
  it("fragt nur nach den Listen, mit demselben Verfahren wie das Postfach", () => {
    const xml = buildElstamAnfrageXml(input);
    expect(datenartVersionFromXml(xml)).toBe("PostfachAnfrage_32");
    expect(xml.match(/<DatenartBereitstellung [^>]*>/g)).toEqual(['<DatenartBereitstellung name="AenderungslisteDUe"/>']);
  });

  it("holt das Datenpaket einer Liste, aber weiter nicht das eines Bescheids", () => {
    const [b] = parsePostfachAntwort(antwort("AenderungslisteDUe"));
    expect(b).toMatchObject({
      id: "be1237nw3vymf411strc2fk7rhakxdvf",
      anhaenge: [{ referenzId: "32550000-0000-0000-0000-000000000000", groesse: 1205, dateityp: "text/xml" }],
    });
    expect(parsePostfachAntwort(antwort("ESB"))[0]!.anhaenge).toEqual([]);
  });

  it("liest beide Kodierungen, Ticket, Teilliste, Referenzdatum und den Tag im Hinweis", () => {
    for (const bytes of [new TextEncoder().encode(liste("UTF-8")), encodeIso885915(liste("ISO-8859-15"))]) {
      const { liste: l } = elstamListeLesen(elstamListeText(bytes));
      expect(l).toMatchObject({ art: "MONATSLISTE", transferTicket: "et1234", anzahlTeillisten: 2 });
      expect(listenmonat(l!)).toEqual({ monat: "2026-07", teil: 2 });
      expect(l!.personen[0]).toMatchObject({
        refDatum: "2026-06-15",
        hinweise: [{ code: "552020103", datum: "2026-06-15", text: "Wechsel des Hauptarbeitgebers. Für später" }, { code: "552020204" }],
      });
      expect(l!.personen[0]!.hinweise[1]!.datum).toBeUndefined();
    }
    expect(listenmonat({ laufendeNummer: "999999999" })).toBeNull();
    expect(elstamListeLesen("<Elster/>")).toEqual({ liste: null, fehler: "Die Datei ist keine Änderungsliste der ELStAM." });
  });

  it("die Simulation hat keine Listen", async () => {
    const r = await new FakeElsterClient().fetchPostfach(buildElstamAnfrageXml(input), new Uint8Array([1]), "1234", { test: true, herstellerId: "74931" });
    expect(r).toMatchObject({ ok: true, bereitstellungen: [], dateien: [] });
  });

  it("behält nur die Blöcke der eigenen Steuernummern (stnrAG), die heutige zuletzt", () => {
    const an = (idnr: string) => `<c:Arbeitnehmer idnr="${idnr}"></c:Arbeitnehmer>`;
    const xml = (inhalt: string) =>
      `<a:Aenderungsliste xmlns:c="x" stnrDUe="5133081508151" transferTicket="et9" art="MONATSLISTE" laufendeNummer="202607001" anzahlTeillisten="1">${inhalt}</a:Aenderungsliste>`;
    const block = (stnr: string, idnr: string) => `<a:Arbeitgeber stnrAG="${stnr}">${an(idnr)}</a:Arbeitgeber>`;
    const eigene = ["2460014512345", "5192070000196"];

    const teils = eigeneListe(
      xml(block("5192070000196", "11111111111") + block("5133081508151", "22222222222") + block("2460014512345", "33333333333")),
      eigene,
    );
    expect(teils.liste!.personen.map((p) => p.idnr)).toEqual(["33333333333", "11111111111"]);
    expect(teils.liste!.hinweise).toEqual([ANDERE_STEUERNUMMER]);
    expect(teils.xml).not.toMatch(/5133081508151|22222222222/);

    const fremd = eigeneListe(xml(block("5133081508151", "22222222222")), eigene);
    expect(fremd).toMatchObject({ xml: "", fehler: null, liste: { art: "MONATSLISTE", transferTicket: "", personen: [], hinweise: [ANDERE_STEUERNUMMER] } });
    // Ohne Angabe des Arbeitgebers, in unbekanntem Aufbau oder kaputt: nichts davon behalten
    for (const inhalt of [
      an("22222222222"),
      `<a:Arbeitgeber>${an("22222222222")}</a:Arbeitgeber>`,
      `<a:Arbeitgeber stnrAG='5192070000196'>${an("22222222222")}</a:Arbeitgeber>`,
    ])
      expect(eigeneListe(xml(inhalt), eigene)).toMatchObject({ xml: "", liste: { personen: [] } });
    expect(eigeneListe("<Elster>22222222222</Elster>", eigene)).toEqual({ xml: "", liste: null, fehler: "Die Datei ist keine Änderungsliste der ELStAM." });
    // Nur eigene Blöcke: kein Hinweis
    expect(eigeneListe(xml(block("5192070000196", "11111111111")), eigene).liste!.hinweise).toEqual([]);
  });
});
