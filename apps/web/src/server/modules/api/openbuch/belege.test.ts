import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/** Eigenbeleg, Zahlungen, Löschen und Storno von Eingangsbelegen und Einnahmen ohne Rechnung über die REST-API */
describe.skipIf(!testDatabaseUrl)("REST-API: Belege und Einnahmen (Postgres)", () => {
  let t: TestApi;

  beforeAll(async () => {
    t = await testApi();
  }, 180_000);
  afterAll(async () => {
    await (await import("../documents.ts")).drainDocumentBackgroundForTests();
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await testFirma(t.sql);
  }, 120_000);

  const eigenbeleg = (extra: Record<string, unknown> = {}) => ({
    documentDate: "2026-11-05",
    supplierName: "Parkhaus Mitte",
    purpose: "Parken beim Kundentermin",
    reason: "Automat ohne Quittung",
    gross: 850,
    category: "kfzSonstige",
    payment: "privat",
    ...extra,
  });
  const saldo = async () => (await t.sql`select coalesce(sum(debit - credit), 0)::int as s, count(*)::int as n from journal_lines`)[0]!;

  it("erfasst eine Ausgabe ohne Rechnung als Eigenbeleg und bucht sie nur mit dem Recht zum Buchen", async () => {
    const anlegen = await t.token(["belege:anlegen"]);
    expect((await t.call(anlegen, "POST", "/belege/eigenbeleg", eigenbeleg({ buchen: true }))).status).toBe(403);
    expect((await t.call(anlegen, "POST", "/belege/eigenbeleg", eigenbeleg({ category: "anlage" }))).status).toBe(422);
    const offen = await t.call(anlegen, "POST", "/belege/eigenbeleg", eigenbeleg());
    expect(offen.json, JSON.stringify(offen.json)).toMatchObject({ booked: false, gross: 850, grund: null });
    expect((await saldo()).n).toBe(0);

    const buchen = await t.token(["belege:anlegen", "belege:buchen"]);
    const gebucht = await t.call(buchen, "POST", "/belege/eigenbeleg", eigenbeleg({ purpose: "Parken beim Lieferanten", buchen: true }));
    expect(gebucht.json).toMatchObject({ booked: true, grund: null });
    expect(await saldo()).toMatchObject({ s: 0, n: 2 });
    expect((await t.call(buchen, "GET", `/belege/${gebucht.json.id}/zahlungen`)).json).toEqual({ data: [] });
  });

  it("löscht nur ungebuchte Belege und storniert gebuchte einmal, beides nur mit eigenem Recht", async () => {
    const buchen = await t.token(["belege:anlegen", "belege:buchen"]);
    const offen = (await t.call(buchen, "POST", "/belege/eigenbeleg", eigenbeleg())).json;
    const gebucht = (await t.call(buchen, "POST", "/belege/eigenbeleg", eigenbeleg({ gross: 900, buchen: true }))).json;
    expect((await t.call(buchen, "DELETE", `/belege/${offen.id}`)).status).toBe(403);

    const token = await t.token(["belege:stornieren"]);
    expect((await t.call(token, "POST", `/belege/${offen.id}/storno`, { reason: "Doppelt erfasst" })).status).toBe(409);
    expect((await t.call(token, "DELETE", `/belege/${offen.id}`)).status).toBe(204);
    expect((await t.call(token, "DELETE", `/belege/${gebucht.id}`)).status).toBe(409);
    expect((await t.call(token, "POST", `/belege/${gebucht.id}/storno`, {})).status).toBe(400);
    const storno = await t.call(token, "POST", `/belege/${gebucht.id}/storno`, { reason: "Doppelt erfasst" });
    expect(storno.status, JSON.stringify(storno.json)).toBe(200);
    expect(storno.json.cancelledOn).not.toBeNull();
    expect((await t.call(token, "POST", `/belege/${gebucht.id}/storno`, { reason: "Noch einmal" })).status).toBe(200);
    expect(await saldo()).toMatchObject({ s: 0, n: 4 });
  });

  it("bucht eine Einnahme ohne Rechnung und ihre Minderung; Wiederholung mit Schlüssel bucht nicht doppelt", async () => {
    const token = await t.token(["einnahmen:buchen", "rechnungen:lesen"]);
    const einnahme = {
      issueDate: "2026-11-10",
      contactId: null,
      purpose: "Barverkauf Flohmarkt",
      taxTreatment: "regulaer",
      amounts: [{ taxRate: 1900, gross: 11_900 }],
    };
    const kopf = { "Idempotency-Key": "einnahme-1" };
    const erste = await t.call(token, "POST", "/einnahmen", einnahme, kopf);
    expect(erste.status, JSON.stringify(erste.json)).toBe(201);
    expect(erste.json).toMatchObject({ status: "final", number: "EIN-2026-0001", gross: 11_900, tax: 1_900 });
    expect((await t.call(token, "POST", "/einnahmen", einnahme, kopf)).json.id).toBe(erste.json.id);
    expect((await t.call(token, "POST", "/einnahmen", { ...einnahme, reducesInvoiceId: erste.json.id })).status).toBe(400);
    const minderung = await t.call(token, "POST", "/einnahmen", {
      ...einnahme,
      kind: "minderung",
      reducesInvoiceId: erste.json.id,
      purpose: "Ein Stück zurückgenommen",
      amounts: [{ taxRate: 1900, gross: 2_380 }],
    });
    expect(minderung.status, JSON.stringify(minderung.json)).toBe(201);
    expect(minderung.json).toMatchObject({ kind: "korrektur", gross: -2_380 });
    expect((await saldo()).s).toBe(0);
    expect((await t.call(await t.token(["rechnungen:entwuerfe"]), "POST", "/einnahmen", einnahme)).status).toBe(403);
  });
});
