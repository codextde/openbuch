import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Ersteinrichtung: Firma und Menü (Postgres)", () => {
  let sql: postgres.Sql;
  let einrichtung: typeof import("../einrichtung.ts");
  let company: typeof import("../../stammdaten/company.ts");
  const today = "2026-12-31";
  const antworten = {
    selbstaendig: "freiberufler",
    kleinunternehmer: false,
    versteuerung: "ist",
    voranmeldung: "vierteljaehrlich",
    ohneVorsteuerabzug: false,
    kontenrahmen: null,
    bereiche: { elsterhinweise: true },
    ausgeblendet: ["/kasse", "/lieferscheine"],
  } as const;
  const firma = {
    name: "Weber Webdesign",
    strasse: "Lindenstr. 12",
    plz: "50674",
    ort: "Köln",
    bundesland: "NW",
    email: "hallo@weber.example",
    steuernummer: "133/8150/8159",
    finanzamt: "Düsseldorf-Altstadt",
    iban: "DE89370400440532013000",
  } as const;
  const speichern = (weiteres: object) => einrichtung.einrichtungSpeichern("test", einrichtung.einrichtungSchema.parse({ ...antworten, ...weiteres }), today);

  beforeAll(async () => {
    sql = await setupTestDb();
    einrichtung = await import("../einrichtung.ts");
    company = await import("../../stammdaten/company.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, vat_frequencies, vat_returns, einrichtung, company, seals, audit_log, audit_chain cascade`;
  });

  it("schreibt Name, Anschrift, Steuernummer und IBAN mit den Antworten in einem Schritt", async () => {
    await speichern({ firma });
    expect(await company.loadCompany()).toMatchObject({ ...firma, rechtsform: "einzelunternehmen", einkunftsart: "selbstaendig", versteuerung: "ist" });
    expect((await company.loadEinrichtung())?.ausgeblendeteBereiche).toEqual(["/kasse", "/lieferscheine"]);
    expect(company.missingCompanyFields(await company.loadCompany())).toEqual([]);
  });

  it("lässt leer, was noch fehlt, und behält die Antworten bei einer falschen IBAN nicht halb", async () => {
    await speichern({ firma: { ...firma, steuernummer: "", finanzamt: "", iban: "", bundesland: null } });
    expect(await company.loadCompany()).toMatchObject({ name: "Weber Webdesign", steuernummer: "", iban: "" });
    await expect(speichern({ firma: { ...firma, iban: "DE89370400440532013001" }, ausgeblendet: [] })).rejects.toThrow(/IBAN/);
    expect((await company.loadEinrichtung())?.ausgeblendeteBereiche).toEqual(["/kasse", "/lieferscheine"]);
  });

  it("lässt die Firmendaten ohne den ersten Schritt, wie sie sind", async () => {
    await speichern({ firma });
    await speichern({});
    expect(await company.loadCompany()).toMatchObject(firma);
  });
});
