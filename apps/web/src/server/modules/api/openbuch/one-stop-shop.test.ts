import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/** Rechnungen, Angebote und Vorlagen an Privatkunden in anderen EU-Ländern mit der Steuer des Ziellands, über die REST-API */
describe.skipIf(!testDatabaseUrl)("REST-API: One-Stop-Shop (Postgres)", () => {
  let t: TestApi;
  let kundin: string;

  beforeAll(async () => {
    t = await testApi();
  }, 180_000);
  afterAll(async () => {
    await leeren(t.sql)`truncate openbuch_oss_wechsel cascade`;
    await t.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await leeren(t.sql)`truncate openbuch_oss_wechsel cascade`;
    await testFirma(t.sql);
    const token = await t.token(["kontakte:schreiben"]);
    kundin = (await t.call(token, "POST", "/kontakte", { name: "Camille Exemple", strasse: "Rue 4", plz: "69002", ort: "Lyon", land: "FR" })).json.id;
  }, 120_000);

  const ab = async () => (await import("../../oss/index.ts")).speichereOssWechsel(AKTEUR, { ab: "2026-05-04", verfahren: "zielland", grund: "schwelle" });
  const beleg = (taxRate: number, rest: object = {}) => ({
    contactId: kundin,
    taxTreatment: "oss_ware",
    taxDetails: { exemption: null, ancillary: null, foreignPlace: { country: "FR", noForeignVat: false }, assetDisposal: false },
    lines: [{ description: "Kaffeemühle", quantity: 1_000, unit: "Stk.", unitPrice: 10_000, taxRate }],
    ...rest,
  });
  const datum = { issueDate: "2026-08-10", serviceFrom: "2026-08-10" };

  it("nennt die Sätze eines EU-Landes am Tag der Leistung und welche Umsatzsteuer für Privatkunden dort gilt", async () => {
    const token = await t.token(["stammdaten:lesen"]);
    const saetze = async (query: string) => (await t.call(token, "GET", `/steuersaetze?${query}`)).json.data.map((s: { rate: number }) => s.rate);
    expect(await saetze("country=fr&date=2026-08-10")).toEqual([2000, 1000, 550, 210]);
    expect(await saetze("country=MC&date=2026-08-10")).toEqual([2000, 1000, 550, 210]);
    expect((await t.call(token, "GET", "/steuersaetze?country=PT")).json.data).toContainEqual(
      expect.objectContaining({ country: "PT", area: "Madeira", law: null }),
    );
    expect(await saetze("country=DE&date=2026-08-10")).toEqual([1900, 700, 0]);
    expect((await t.call(token, "GET", "/steuersaetze?country=CH")).json.error.issues[0].path).toBe("country");
    expect((await t.call(token, "GET", "/firma")).json.euConsumerTax).toBe("inland");
    await ab();
    expect((await t.call(token, "GET", "/firma")).json.euConsumerTax).toBe("zielland");
  });

  it("schreibt eine Rechnung mit französischer Steuer fest und lehnt den falschen Satz und die Zeit davor ab", async () => {
    const token = await t.token(["rechnungen:entwuerfe", "rechnungen:festschreiben"], "*", { finalizeUnpaid: true });
    const versuch = async (taxRate: number) => {
      const entwurf = await t.call(token, "POST", "/rechnungen", beleg(taxRate, datum));
      expect(entwurf.status, JSON.stringify(entwurf.json)).toBe(201);
      return t.call(token, "POST", `/rechnungen/${entwurf.json.id}/festschreiben`, {});
    };
    const zuFrueh = await versuch(2000);
    expect([zuFrueh.status, JSON.stringify(zuFrueh.json)]).toEqual([422, expect.stringContaining("deutsche Umsatzsteuer")]);
    await ab();
    const falsch = await versuch(1900);
    expect([falsch.status, JSON.stringify(falsch.json)]).toEqual([422, expect.stringContaining("gab es in Frankreich")]);
    const fest = await versuch(2000);
    expect(fest.status, JSON.stringify(fest.json)).toBe(200);
    const gelesen = (await t.call(token, "GET", `/rechnungen/${fest.json.id}`)).json;
    expect(gelesen).toMatchObject({ net: 10_000, tax: 2_000, gross: 12_000, taxTreatment: "oss_ware", taxDetails: { foreignPlace: { country: "FR" } } });
  }, 60_000);

  it("nimmt die Behandlung auch an Angeboten und Vorlagen", async () => {
    await ab();
    const token = await t.token(["angebote:entwuerfe", "angebote:festschreiben", "rechnungen:vorlagen-anlegen", "rechnungen:lesen"]);
    const angebot = await t.call(token, "POST", "/angebote", beleg(550, { issueDate: "2026-08-10", validUntil: "2026-12-31" }));
    expect(angebot.json, JSON.stringify(angebot.json)).toMatchObject({ taxTreatment: "oss_ware", tax: 550 });
    expect((await t.call(token, "POST", `/angebote/${angebot.json.id}/festschreiben`, {})).status).toBe(200);
    const vorlage = await t.call(
      token,
      "POST",
      "/rechnungen/wiederkehrend",
      beleg(2000, { name: "Abo", nextDate: "2027-01-01", recurrence: "P1M", taxTreatment: "oss_digital" }),
    );
    expect(vorlage.status, JSON.stringify(vorlage.json)).toBe(201);
    const gelesen = await t.call(token, "GET", `/rechnungen/wiederkehrend/${vorlage.json.id}`);
    expect(gelesen.json).toMatchObject({ taxTreatment: "oss_digital", lines: [{ taxRate: 2000 }] });
  }, 60_000);
});
