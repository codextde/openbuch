import type { ElsterClient, ElsterResult, PostfachResult } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";

/*
 * ELStAM über ERiC mit Postgres (elstam-eric.ts, elstam-listen.ts) gegen einen nachgestellten ELSTER-Server: Er nimmt Meldungen an,
 * liefert Listen im Aufbau von Aenderungsliste-v2.xsd und merkt sich, was bestätigt wurde. Es geht nichts hinaus.
 */

const PERSON: EmployeeInput = {
  vorname: "Lena",
  nachname: "Beispiel",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1990-04-12",
  steuerId: "47291830467",
  steuerklasse: 1,
  konfession: "ev",
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  u1Satz: 160,
  u2Satz: 44,
  eintritt: "2026-10-01",
  iban: "DE89 3704 0044 0532 0130 00",
};
const OK = { code: 0, message: "ok", responseXml: "<r/>", serverResponseXml: "<s/>" };

const klasse = (ab: string, nummer: number, kinder = "0.0") =>
  `<c:BasisELStAM gueltigAb="${ab}"><c:Steuerklasse nummer="${nummer}"/><c:Kinderfreibetrag anzahl="${kinder}"/><c:Kirchensteuer konfession="ev"/><c:Faktor wert="0"/><c:Freibetrag jahr="0" monat="0" woche="0" tag="0"/></c:BasisELStAM>`;
const hinweis = (code: string, typ = "INFORMATION", datum = "") =>
  `<c:AN-Verfahrenshinweis code="${code}"${datum && ` datum="${datum}"`} message="Hinweis ${code}" type="${typ}"/>`;
interface Liste {
  art: string;
  ticket?: string;
  nummer?: string;
  teile?: number;
  /** Inhalt je Steuer-ID */
  personen?: Record<string, string>;
  agHinweis?: string;
  /** Steuernummer des Arbeitgebers im Block */
  stnr?: string;
}
const EIGENE = "2460014512345";
const FREMDE = "5133081508151";
const liste = ({ art, ticket = "0", nummer = "202612001", teile = 1, personen = {}, agHinweis = "552010000", stnr = EIGENE }: Liste) =>
  `<?xml version="1.0" encoding="UTF-8"?><Aenderungsliste xmlns="http://finkonsens.de/lavendel/datenuebermittler/aenderungsliste/v2" xmlns:c="http://finkonsens.de/lavendel/datenuebermittler/types/complex/v2" stnrDUe="${FREMDE}" transferTicket="${ticket}" nutzdatenTicket="1" art="${art}" laufendeNummer="${nummer}" anzahlTeillisten="${teile}" schemaversion="2"><Arbeitgeber stnrAG="${stnr}">${Object.entries(
    personen,
  )
    .map(([idnr, inhalt]) => `<c:Arbeitnehmer idnr="${idnr}">${inhalt}</c:Arbeitnehmer>`)
    .join("")}<c:AG-Verfahrenshinweis code="${agHinweis}" message="Hinweis ${agHinweis}" type="INFORMATION"/></Arbeitgeber></Aenderungsliste>`;
const merkmale = (...staende: string[]) => `<c:ListeBasisELStAM>${staende.join("")}</c:ListeBasisELStAM>`;

/** ELSTER mit Postfach: `postfach` füllt der Test, `bestaetigt` und `gesendet` liest er danach */
function server() {
  const stand = { postfach: new Map<string, string>(), bestaetigt: [] as string[], gesendet: [] as string[], anfragen: [] as string[], bestaetigungOk: true };
  const antwort = (ok: boolean, extra: Partial<ElsterResult> = {}): ElsterResult => ({ ...OK, ok, ...extra });
  const client: ElsterClient = {
    validate: async () => antwort(true),
    send: async (xml, _pfx, _pin, { test }) => {
      expect(xml.includes("<Testmerker>")).toBe(test);
      if (xml.includes("PostfachBestaetigung")) {
        if (!stand.bestaetigungOk) return antwort(false, { code: 610001050, message: "Server nicht erreichbar" });
        stand.bestaetigt.push(...[...xml.matchAll(/<Bereitstellung id="([^"]+)"/g)].map((m) => m[1]!));
        return antwort(true);
      }
      stand.gesendet.push(xml);
      return antwort(true, { transferTicket: `et-${stand.gesendet.length}` });
    },
    fetchPostfach: async (xml): Promise<PostfachResult> => {
      stand.anfragen.push(xml);
      const eintraege = [...stand.postfach];
      return {
        ...antwort(true),
        bereitstellungen: eintraege.map(([id]) => ({
          id,
          datenart: "AenderungslisteDUe",
          groesse: 1,
          veranlagungszeitraum: "",
          steuernummer: "",
          bescheiddatum: "",
          anhaenge: [{ dateibezeichnung: "Änderungsliste", dateityp: "text/xml", referenzId: `ref-${id}`, groesse: 1 }],
        })),
        dateien: eintraege.map(([id, inhalt]) => ({ referenzId: `ref-${id}`, inhalt: new TextEncoder().encode(inhalt) })),
      };
    },
  };
  return { client, stand };
}

describe.skipIf(!testDatabaseUrl)("ELStAM über ERiC (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const zugang = { pin: "1234", herstellerId: "12345" };

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    const { encrypt } = await import("../../crypto.ts");
    await leeren(
      sql,
    )`truncate openbuch_elstam, openbuch_elstam_ergebnisse, openbuch_elstam_listen, openbuch_elstam_sendungen, elster_certificates, payslip_cancellations, payslips, payroll_runs, employees, journal_lines, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'soll', 'gmbh')`;
    await sql`insert into elster_certificates (filename, ciphertext) values ('firma.pfx', ${encrypt(new Uint8Array([1]))})`;
  });

  const status = async (id: string, heute: string) => (await lohn.elstamUebersicht(heute)).personen.find((p) => p.id === id)!.status;
  const anmelden = (client: ElsterClient, employeeId: string, heute: string, kind: "validate" | "test" | "send" = "send") =>
    lohn.elstamSenden(actor, client, { ...zugang, employeeId, kind, art: "anmeldung", gueltigAb: "2026-10-01", hauptarbeitgeber: true, freibetrag: 0, heute });
  const abholen = (client: ElsterClient, heute: string, kind: "test" | "send" = "send") => lohn.elstamAbholen(actor, client, { ...zugang, kind, heute });

  it("meldet an, holt die Bestätigung, übernimmt die Merkmale auf Knopfdruck, fragt den Monat ab und meldet ab", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { client, stand } = server();
    await anmelden(client, id, "2026-10-05");
    expect(stand.gesendet[0]).toContain(
      'idnr="47291830467" gebdat="19900412" refDatumAG="20261001" beschaeftigungsbeginn="20261001" istHauptarbeitgeber="true"',
    );
    expect(stand.gesendet[0]).toContain("<HerstellerID>12345</HerstellerID>");
    // Übermittelt heißt nicht angemeldet: Erst die Liste bestätigt es
    expect(await status(id, "2026-10-05")).toBe("offen");
    expect((await lohn.elstamEricStand("2026-10-05")).wartend).toEqual([{ employeeId: id, art: "anmeldung", datum: "2026-10-05", ueberfaellig: false }]);
    await expect(anmelden(client, id, "2026-10-06")).rejects.toThrow(/Antwort steht noch aus/);

    stand.postfach.set(
      "b1",
      liste({ art: "ANMELDEBESTAETIGUNGSLISTE", ticket: "et-1", personen: { "47291830467": merkmale(klasse("20261001", 3, "1.0")) + hinweis("552020000") } }),
    );
    expect(await abholen(client, "2026-10-08")).toEqual({ ok: true, message: "1 neue Liste abgeholt." });
    expect(stand.anfragen[0]).toContain('<DatenartBereitstellung name="AenderungslisteDUe"/>');
    expect(stand.bestaetigt).toEqual(["b1"]);
    expect(await status(id, "2026-10-08")).toBe("angemeldet");

    const { empfangen, wartend } = await lohn.elstamEricStand("2026-10-08");
    expect(wartend).toEqual([]);
    expect(empfangen).toMatchObject([{ employeeId: id, hinweise: [], staende: [{ ab: "2026-10", werte: { steuerklasse: 3, kinderfreibetraege: 1000 } }] }]);
    // In den Lohndaten gelten sie erst nach dem Übernehmen; bis dahin erinnert die Prüfung des Monats
    const daten = async (monat: number) => (await lohn.monatspruefung(2026, monat)).filter((p) => p.link === "/lohn/elstam").map((p) => p.text);
    expect((await lohn.getEmployee(id))!.steuerklasse).toBe(1);
    expect(await daten(10)).toContain("Abgeholte Steuermerkmale (ELStAM) sind noch nicht übernommen.");
    await lohn.elstamUebernehmen(actor, [empfangen[0]!.id], true);
    expect((await lohn.getEmployee(id))!.steuerklasse).toBe(3);
    expect((await lohn.elstamEricStand("2026-10-08")).empfangen).toEqual([]);

    // Zwei Teillisten: Der Monat gilt erst mit beiden als abgefragt
    stand.postfach.set("b2", liste({ art: "MONATSLISTE", nummer: "202611002", teile: 2, agHinweis: "552010001" }));
    await abholen(client, "2026-11-04");
    expect((await lohn.elstamUebersicht("2026-11-04")).monate).toEqual([]);
    stand.postfach.set(
      "b3",
      liste({ art: "MONATSLISTE", nummer: "202611001", teile: 2, personen: { "47291830467": merkmale(klasse("20261115", 4)) + hinweis("552020000") } }),
    );
    expect((await abholen(client, "2026-11-05")).message).toBe("1 neue Liste abgeholt.");
    expect((await lohn.elstamUebersicht("2026-11-05")).monate).toMatchObject([{ monat: "2026-11", datum: "2026-11-05" }]);
    expect(stand.bestaetigt).toEqual(["b1", "b2", "b3"]);

    await expect(
      lohn.elstamSenden(actor, client, { ...zugang, employeeId: id, kind: "send", art: "abmeldung", gueltigAb: "2026-12-31", heute: "2026-12-30" }),
    ).rejects.toThrow(/letzten Tag/);
    await lohn.elstamSenden(actor, client, { ...zugang, employeeId: id, kind: "send", art: "abmeldung", gueltigAb: "2026-12-31", heute: "2027-01-04" });
    expect(stand.gesendet[1]).toContain('refDatumAG="20261001" abmeldeDatum="20261231"');
    stand.postfach.set(
      "b4",
      liste({ art: "ABMELDEBESTAETIGUNGSLISTE", ticket: "et-2", nummer: "202701001", personen: { "47291830467": hinweis("552020001") } }),
    );
    await abholen(client, "2027-01-07");
    expect(await status(id, "2027-01-07")).toBe("abgemeldet");
    // Nichts zu tun: Die Bestätigung der Abmeldung steht nicht als offen da
    expect((await lohn.elstamEricStand("2027-01-07")).empfangen.filter((e) => e.staende.length === 0)).toEqual([]);
  });

  it("vermerkt eine abgelehnte Anmeldung nicht, zeigt den Grund und lässt neu senden", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { client, stand } = server();
    await anmelden(client, id, "2026-10-05");
    stand.postfach.set("b1", liste({ art: "ANMELDEBESTAETIGUNGSLISTE", ticket: "et-1", personen: { "47291830467": hinweis("552020202", "ABLEHNUNG") } }));
    await abholen(client, "2026-10-08");
    expect(await status(id, "2026-10-08")).toBe("offen");
    const [offen] = (await lohn.elstamEricStand("2026-10-08")).empfangen;
    expect(offen).toMatchObject({ abgelehnt: true, hinweise: ["Hinweis 552020202"], staende: [] });
    await lohn.elstamUebernehmen(actor, [offen!.id], false);
    await anmelden(client, id, "2026-10-09");
    expect(stand.gesendet).toHaveLength(2);
  });

  it("wird die Firma Nebenarbeitgeber, nennt die Abmeldung das neue Referenzdatum (Verfahrenshinweis 552020103)", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { client, stand } = server();
    await lohn.elstamEintragen(actor, { employeeId: id, art: "anmeldung", datum: "2026-10-05", gueltigAb: "2026-10-01", hauptarbeitgeber: true }, "2026-10-05");
    stand.postfach.set(
      "b1",
      liste({ art: "MONATSLISTE", personen: { "47291830467": merkmale(klasse("20261116", 6)) + hinweis("552020103", "INFORMATION", "20261116") } }),
    );
    await abholen(client, "2026-12-03");
    const [p] = (await lohn.elstamUebersicht("2026-12-03")).personen;
    expect(p!.verlauf[0]).toMatchObject({ art: "anmeldung", gueltigAb: "2026-11-16", angaben: { hauptarbeitgeber: false } });
    await lohn.elstamSenden(actor, client, { ...zugang, employeeId: id, kind: "send", art: "abmeldung", gueltigAb: "2026-12-31", heute: "2026-12-31" });
    expect(stand.gesendet[0]).toContain('refDatumAG="20261116"');
  });

  it("liest eine Bestätigung vor der Monatsliste aus derselben Abholung, auch mit der Nummer 999999999", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { client, stand } = server();
    await anmelden(client, id, "2026-10-05");
    const person = (inhalt: string) => ({ "47291830467": inhalt });
    stand.postfach.set(
      "b1",
      liste({ art: "MONATSLISTE", nummer: "202611001", personen: person(merkmale(klasse("20261116", 6)) + hinweis("552020103", "INFORMATION", "20261116")) }),
    );
    stand.postfach.set(
      "b2",
      liste({ art: "ANMELDEBESTAETIGUNGSLISTE", ticket: "et-1", nummer: "999999999", personen: person(merkmale(klasse("20261001", 3))) }),
    );
    await abholen(client, "2026-12-03");
    const [p] = (await lohn.elstamUebersicht("2026-12-03")).personen;
    expect(p!.verlauf[0]).toMatchObject({ art: "anmeldung", gueltigAb: "2026-11-16", angaben: { hauptarbeitgeber: false } });
  });

  it("holt nach, was beim letzten Mal nicht bestätigt wurde, ohne die Liste doppelt zu speichern", async () => {
    const { client, stand } = server();
    stand.postfach.set("b1", liste({ art: "MONATSLISTE", personen: { "99999999999": hinweis("552020000") } }));
    stand.postfach.set("b2", "<kaputt/>");
    stand.bestaetigungOk = false;
    expect(await abholen(client, "2026-12-03")).toMatchObject({ ok: false, message: expect.stringContaining("innerhalb von 24 Stunden") });
    stand.bestaetigungOk = true;
    expect(await abholen(client, "2026-12-03")).toEqual({ ok: true, message: "Keine neuen Listen." });
    expect(stand.bestaetigt.sort()).toEqual(["b1", "b2"]);
    const { listen } = await lohn.elstamEricStand("2026-12-03");
    expect(listen).toHaveLength(2);
    expect(listen.find((l) => l.fehler)).toMatchObject({ bestaetigt: true, fehler: "Die Datei ist keine Änderungsliste der ELStAM." });
    expect(listen.find((l) => !l.fehler)).toMatchObject({ monat: "2026-12", unbekannt: ["99999999999"] });
  });

  it("ändert mit Prüfen, Testfall und Testliste nichts am Stand und sendet echt nie ohne Hersteller-ID", async () => {
    const id = await lohn.saveEmployee(actor, null, PERSON);
    const { client, stand } = server();
    await anmelden(client, id, "2026-10-05", "validate");
    await anmelden(client, id, "2026-10-05", "test");
    stand.postfach.set(
      "t1",
      liste({ art: "ANMELDEBESTAETIGUNGSLISTE", ticket: "et-1", personen: { "47291830467": merkmale(klasse("20261001", 3)) + hinweis("552020000") } }),
    );
    await abholen(client, "2026-10-08", "test");
    expect(await status(id, "2026-10-08")).toBe("offen");
    const [offen] = (await lohn.elstamEricStand("2026-10-08")).empfangen;
    expect(offen!.test).toBe(true);
    await lohn.elstamUebernehmen(actor, [offen!.id], true);
    expect((await lohn.getEmployee(id))!.steuerklasse).toBe(1);
    await expect(
      lohn.elstamSenden(actor, client, {
        pin: "1234",
        employeeId: id,
        kind: "send",
        art: "anmeldung",
        gueltigAb: "2026-10-01",
        hauptarbeitgeber: true,
        freibetrag: 0,
        heute: "2026-10-05",
      }),
    ).rejects.toThrow(/Hersteller-ID/);
    await expect(anmelden(client, id, "2026-09-20")).rejects.toThrow(/in der Zukunft/);
    expect(await sql`select kind from openbuch_elstam_sendungen order by created_at`).toMatchObject([{ kind: "validate" }, { kind: "test" }]);
  });

  describe("mit einem Zertifikat für zwei Firmen: ELSTER liefert je Zertifikat, stnrAG nennt den Arbeitgeber", () => {
    const LENA = "47291830467";
    const FREMD = "57549285017";
    const fremderBlock = { stnr: FREMDE, personen: { [LENA]: merkmale(klasse("20261101", 6)), [FREMD]: merkmale(klasse("20261101", 5)) } };
    /** Beide Blöcke in einer Liste, der fremde zuerst */
    const gemischt = (l: Liste) => {
      const block = (x: string) => /<Arbeitgeber.*<\/Arbeitgeber>/s.exec(x)![0];
      const eigene = liste(l);
      return eigene.replace(block(eigene), () => block(liste({ ...l, ...fremderBlock })) + block(eigene));
    };
    const spuren = async () =>
      Number(
        (
          await sql`select (select count(*) from openbuch_elstam_listen l where l::text like ${`%${FREMD}%`} or l::text like ${`%${FREMDE}%`})
            + (select count(*) from audit_log a where a::text like ${`%${FREMD}%`} or a::text like ${`%${FREMDE}%`}) as zahl`
        )[0]!.zahl,
      );
    const HINWEIS = ["Die Liste enthält Angaben zu einer anderen Steuernummer. OpenBuch hat sie verworfen."];

    it("verwirft, was zu einer anderen Steuernummer gehört, und bestätigt die Liste trotzdem", async () => {
      const id = await lohn.saveEmployee(actor, null, PERSON);
      const { client, stand } = server();
      await lohn.elstamEintragen(
        actor,
        { employeeId: id, art: "anmeldung", datum: "2026-10-05", gueltigAb: "2026-10-01", hauptarbeitgeber: true },
        "2026-10-05",
      );
      stand.postfach.set(
        "b1",
        liste({ art: "MONATSLISTE", nummer: "202611001", ...fremderBlock }).replace(`idnr="${LENA}"`, `idnr="${LENA}" refDatumAG="20261101"`),
      );
      expect(await abholen(client, "2026-11-03")).toEqual({ ok: true, message: "1 neue Liste abgeholt." });
      expect(stand.bestaetigt).toEqual(["b1"]);
      const { empfangen, listen } = await lohn.elstamEricStand("2026-11-03");
      expect(empfangen).toEqual([]);
      expect(listen).toMatchObject([{ art: "MONATSLISTE", unbekannt: [], fehler: null, hinweise: HINWEIS }]);
      // Weder ein neues Referenzdatum noch ein abgefragter Monat
      const { personen, monate } = await lohn.elstamUebersicht("2026-11-03");
      expect(personen[0]!.verlauf).toMatchObject([{ art: "anmeldung", gueltigAb: "2026-10-01" }]);
      expect(monate).toEqual([]);
      expect(await spuren()).toBe(0);
    });

    it("übernimmt aus einer gemischten Liste nur den eigenen Block, auch wenn beide dieselbe Person nennen", async () => {
      const id = await lohn.saveEmployee(actor, null, PERSON);
      const { client, stand } = server();
      stand.postfach.set("b1", gemischt({ art: "MONATSLISTE", nummer: "202611001", personen: { [LENA]: merkmale(klasse("20261101", 3)) } }));
      expect(await abholen(client, "2026-11-03")).toEqual({ ok: true, message: "1 neue Liste abgeholt." });
      expect(stand.bestaetigt).toEqual(["b1"]);
      const { empfangen, listen } = await lohn.elstamEricStand("2026-11-03");
      expect(empfangen).toMatchObject([{ employeeId: id, staende: [{ ab: "2026-11", werte: { steuerklasse: 3 } }] }]);
      expect(listen).toMatchObject([{ unbekannt: [], fehler: null, hinweise: HINWEIS }]);
      expect((await lohn.elstamUebersicht("2026-11-03")).monate).toMatchObject([{ monat: "2026-11" }]);
      expect(await spuren()).toBe(0);
    });

    it("lässt sich von einer Liste, die sich nicht speichern lässt, bei den anderen nicht aufhalten", async () => {
      await lohn.saveEmployee(actor, null, PERSON);
      const { client, stand } = server();
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      // Das Zeichen U+0000 nimmt Postgres in keinem Text an
      stand.postfach.set("b1", liste({ art: "MONATSLISTE", nummer: "202611001", personen: { [LENA]: hinweis("552020\u0000") } }));
      stand.postfach.set("b2", liste({ art: "MONATSLISTE", nummer: "202612001", personen: { [LENA]: merkmale(klasse("20261201", 3)) } }));
      const antwort = await abholen(client, "2026-12-03");
      expect(antwort).toEqual({
        ok: false,
        message:
          "1 neue Liste abgeholt. 1 Liste ließ sich nicht speichern und ist nicht bestätigt. Hol sie noch einmal ab; hilft das nicht, sieh in Mein ELSTER nach.",
      });
      expect(stand.bestaetigt).toEqual(["b2"]);
      expect((await lohn.elstamEricStand("2026-12-03")).empfangen).toHaveLength(1);
      expect(JSON.stringify(log.mock.calls)).not.toContain(LENA);
      log.mockRestore();
    });

    it("nimmt nach einem Wechsel des Finanzamts die Steuernummer der eigenen Sendungen weiter an und holt nach, was mit falscher Nummer verworfen war", async () => {
      const id = await lohn.saveEmployee(actor, null, PERSON);
      const { client, stand } = server();
      await anmelden(client, id, "2026-10-05");
      stand.postfach.set(
        "b1",
        liste({ art: "ANMELDEBESTAETIGUNGSLISTE", ticket: "et-1", nummer: "999999999", personen: { [LENA]: merkmale(klasse("20261001", 1)) } }),
      );
      stand.postfach.set(
        "b2",
        liste({ art: "MONATSLISTE", nummer: "202611001", stnr: "2475011245678", personen: { [LENA]: merkmale(klasse("20261101", 3)) } }),
      );
      await sql`update company set steuernummer = '60/146/12344'`;
      await abholen(client, "2026-11-03");
      expect(await status(id, "2026-11-03")).toBe("angemeldet");
      expect((await lohn.elstamEricStand("2026-11-03")).empfangen).toHaveLength(1);
      await sql`update company set steuernummer = '75/112/45678'`;
      expect((await abholen(client, "2026-11-04")).message).toBe("1 neue Liste abgeholt.");
      expect((await lohn.elstamEricStand("2026-11-04")).empfangen.map((e) => e.staende[0]!.werte.steuerklasse).sort()).toEqual([1, 3]);
      expect((await abholen(client, "2026-11-05")).message).toBe("Keine neuen Listen.");
    });
  });
});
