import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../../test-db.ts";
import { raeumen, testApi, testFirma, type TestApi } from "./test-zugang.ts";

/** Kopf Idempotency-Key: was nach einem Abbruch gilt und was dabei gespeichert bleibt */
describe.skipIf(!testDatabaseUrl)("REST-API: Wiederholungen (Postgres)", () => {
  let t: TestApi;
  let wiederholung: typeof import("./wiederholung.ts");

  beforeAll(async () => {
    t = await testApi();
    wiederholung = await import("./wiederholung.ts");
  }, 180_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await t.sql`delete from webhooks`;
    await testFirma(t.sql);
  }, 120_000);

  it("führt nach einem unerwarteten Fehler nichts ein zweites Mal aus, sondern sagt, dass das Ergebnis unbekannt ist", async () => {
    const token = await t.token(["kontakte:schreiben", "rechnungen:entwuerfe", "rechnungen:festschreiben", "rechnungen:stornieren"], "*", {
      finalizeUnpaid: true,
    });
    const kunde = (await t.call(token, "POST", "/kontakte", { name: "Kundin", strasse: "Weg 1", plz: "10115", ort: "Berlin" })).json.id;
    const lines = [1, 2].map((nr) => ({ description: `Ware ${nr}`, quantity: 1_000, unit: "Stk.", unitPrice: 1_000, taxRate: 1900 }));
    const { id } = (await t.call(token, "POST", "/rechnungen", { contactId: kunde, issueDate: "2026-11-02", serviceFrom: "2026-11-02", lines })).json;
    expect((await t.call(token, "POST", `/rechnungen/${id}/festschreiben`, {})).status).toBe(200);
    const kopf = { "Idempotency-Key": "korrektur-1" };
    const korrigieren = () => t.call(token, "POST", `/rechnungen/${id}/korrektur`, { positions: [2], festschreiben: true }, kopf);
    // Beim Buchen bricht die Datenbank ab, wie bei einem Ausfall
    await t.sql.unsafe(`create or replace function test_ausfall() returns trigger language plpgsql as $$ begin raise exception 'Ausfall' using errcode = '58000'; end $$;
      create trigger zz_ausfall before insert on journal_entries for each row execute function test_ausfall();`);
    const stumm = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await korrigieren()).status).toBe(500);
    } finally {
      stumm.mockRestore();
      await t.sql.unsafe("drop trigger zz_ausfall on journal_entries; drop function test_ausfall();");
    }
    const korrekturen = () => t.sql`select status from invoices where kind = 'korrektur'`;
    expect(await korrekturen()).toEqual([]);
    const nochmal = await korrigieren();
    expect([nochmal.status, nochmal.json.error.message]).toEqual([409, expect.stringContaining("Ergebnis ist unbekannt")]);
    expect(nochmal.headers.get("retry-after")).toBeNull();
    expect(await korrekturen()).toEqual([]);
  }, 60_000);

  it("gibt den Schlüssel nach einer Absage frei und lässt ihn liegen, wenn der Server mittendrin ausfiel", async () => {
    await t.token(["kontakte:lesen"]);
    const [zugang] = await t.sql`select id from mcp_tokens`;
    const aufruf = { tokenId: zugang!.id as string, schluessel: randomUUID(), anfrage: "a".repeat(64) };
    const run = vi.fn(async () => ({ status: 422, body: { error: {} } }));
    await wiederholung.einmalig(aufruf, run);
    await wiederholung.einmalig(aufruf, run);
    expect(run).toHaveBeenCalledTimes(2);
    await t.sql`insert into openbuch_api_wiederholungen (token_id, schluessel, anfrage, created_at) values (${aufruf.tokenId}, 'alt', ${aufruf.anfrage}, now() - interval '11 minutes')`;
    const nachAusfall = await wiederholung.einmalig({ ...aufruf, schluessel: "alt" }, run);
    expect(nachAusfall).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining("Ergebnis ist unbekannt") } } });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("speichert die Antwort verschlüsselt, auch das Secret eines Webhooks, und vergisst sie nach einem Tag", async () => {
    const token = await t.token(["webhooks:verwalten", "webhooks:intern", "kontakte:lesen"]);
    const anlegen = () => t.call(token, "POST", "/webhooks", { url: "http://192.0.2.1/x", events: ["kontakt.angelegt"] }, { "Idempotency-Key": "w-1" });
    const erst = await anlegen();
    expect(erst.json.secret).toMatch(/^whsec_/);
    const [zeile] = await t.sql`select encode(antwort, 'escape') as antwort, openbuch_api_wiederholungen::text as alles from openbuch_api_wiederholungen`;
    expect(zeile!.antwort).not.toContain("secret");
    expect(zeile!.alles).not.toContain(erst.json.secret);
    const wieder = await anlegen();
    expect([wieder.json.secret, wieder.headers.get("idempotency-replayed")]).toEqual([erst.json.secret, "true"]);
    expect(await wiederholung.schluesselAufraeumen()).toBe(0);
    await t.sql`update openbuch_api_wiederholungen set created_at = now() - interval '25 hours'`;
    expect(await wiederholung.schluesselAufraeumen()).toBe(1);
    expect(await t.sql`select 1 from openbuch_api_wiederholungen`).toHaveLength(0);
  });
});
