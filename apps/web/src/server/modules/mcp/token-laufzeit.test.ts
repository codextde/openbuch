import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tokenStufen } from "../../../lib/token-gueltigkeit.ts";
import { testDatabaseUrl } from "../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "../api/openbuch/test-zugang.ts";
import { endeAus } from "./laufzeit.ts";

describe("Gültigkeit eines Tokens", () => {
  const jetzt = new Date("2027-01-15T10:00:00Z");

  it("zählt Tage oder gilt bis Mitternacht des genannten Tages in Deutschland, höchstens 24 Monate", () => {
    expect(endeAus({ days: 30 }, jetzt).toISOString()).toBe("2027-02-14T10:00:00.000Z");
    expect(endeAus({ until: "2027-06-30" }, jetzt).toISOString()).toBe("2027-06-30T22:00:00.000Z");
    expect(endeAus({ until: "2029-01-15" }, jetzt).toISOString()).toBe("2029-01-15T23:00:00.000Z");
    for (const falsch of [{ until: "2029-01-16" }, { until: "2027-01-15" }, {}, { days: 30 as const, until: "2027-06-30" }])
      expect(() => endeAus(falsch, jetzt), JSON.stringify(falsch)).toThrow();
  });

  it("erinnert 30 und 7 Tage vorher, an ein Token für 30 Tage nur einmal", () => {
    expect(tokenStufen("2027-01-01", "2027-04-01")).toEqual([30, 7]);
    expect(tokenStufen("2027-01-01", "2027-01-31")).toEqual([7]);
    expect(tokenStufen("2027-01-01", "2027-01-10")).toEqual([]);
  });
});

describe.skipIf(!testDatabaseUrl)("Tokens verlängern, kopieren und vor dem Ende erinnern (Postgres)", () => {
  let t: TestApi;
  let mcp: typeof import("./index.ts");
  let fristen: typeof import("../finanzamt/index.ts");
  let webhooks: typeof import("../webhooks/index.ts");

  beforeAll(async () => {
    t = await testApi();
    [mcp, fristen, webhooks] = await Promise.all([import("./index.ts"), import("../finanzamt/index.ts"), import("../webhooks/index.ts")]);
    webhooks.setAnstossenForTests(false);
  }, 120_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    await raeumen(t.sql);
    await t.sql`delete from webhooks`;
    await testFirma(t.sql);
    await mcp.setMcpEnabled(AKTEUR, true);
  }, 120_000);

  const anlegen = async (angelegt: string) => (await mcp.createMcpToken({ name: "Shop", days: 90, scopes: ["kontakte:lesen"] }, new Date(angelegt), AKTEUR)).id;
  const liste = async () => (await mcp.listMcpTokens()).map(({ id, status, scopes }) => ({ id, status, scopes }));

  it("verlängert dasselbe Token, auch ein abgelaufenes, aber kein widerrufenes und nicht auf ein früheres Ende", async () => {
    const { id, token } = await mcp.createMcpToken({ name: "Shop", days: 30, scopes: ["kontakte:lesen"] }, new Date(Date.now() - 40 * 86_400_000), AKTEUR);
    expect((await t.call(token, "GET", "/kontakte")).status).toBe(401);
    await mcp.renewMcpToken(AKTEUR, { id, days: 365 });
    expect((await t.call(token, "GET", "/kontakte")).status).toBe(200);
    await expect(mcp.renewMcpToken(AKTEUR, { id, days: 30 })).rejects.toThrow("gilt schon bis");
    await expect(mcp.renewMcpToken("fremd", { id, days: 730 })).rejects.toThrow("Inhaber");
    await mcp.revokeMcpToken(AKTEUR, id);
    await expect(mcp.renewMcpToken(AKTEUR, { id, days: 730 })).rejects.toThrow("widerrufenes");
    expect((await t.sql`select action from token_events order by id`).slice(-3).map((z) => z.action)).toEqual(["angelegt", "verlängert", "widerrufen"]);
  }, 60_000);

  it("kopiert Rechte und Quelle in ein neues Token, das alte gilt weiter", async () => {
    const alt = await t.token(["rechnungen:festschreiben", "kontakte:lesen"], "*", { finalizeUnpaid: true });
    const { id } = (await t.call(alt, "GET", "/token")).json;
    const { token: neu } = await mcp.copyMcpToken(AKTEUR, { id, name: "Shop neu", days: 730 });
    expect(neu).not.toBe(alt);
    const angaben = (await t.call(neu, "GET", "/token")).json;
    expect(angaben).toMatchObject({ name: "Shop neu", scopes: ["kontakte:lesen", "rechnungen:festschreiben"], source: "*", unpaid: true });
    expect((await t.call(alt, "GET", "/token")).status).toBe(200);
    expect(await liste()).toHaveLength(2);
  }, 60_000);

  it("nimmt beim Kopieren Webhooks und Entwürfe mit, damit das Programm ohne Lücke umsteigt", async () => {
    const alt = await t.token(["webhooks:verwalten", "webhooks:intern", "kontakte:lesen", "haben:entwuerfe"]);
    const { id } = (await t.call(alt, "GET", "/token")).json;
    const webhook = (await t.call(alt, "POST", "/webhooks", { url: "http://192.0.2.1/x", events: ["kontakt.angelegt"] })).json.id;
    const [entwurf] = await t.sql`insert into quotes (status, issue_date, valid_until, external_source, external_id)
      values ('draft', '2027-01-01', '2027-01-31', '_haben-ki-assistent', ${`${id}:angebot-1`}) returning id`;
    const neu = await mcp.copyMcpToken(AKTEUR, { id, name: "Shop neu", days: 730 });
    await mcp.revokeMcpToken(AKTEUR, id);
    expect((await t.call(neu.token, "GET", `/webhooks/${webhook}`)).json).toMatchObject({ id: webhook });
    expect(await t.sql`select token_id from webhooks`).toEqual([{ token_id: neu.id }]);
    expect(await t.sql`select external_id from quotes where id = ${entwurf!.id}`).toEqual([{ external_id: `${neu.id}:angebot-1` }]);
  }, 60_000);

  it("gibt Tokens aus der Zeit davor beim Update die neuen Rechte, Apps nicht", async () => {
    const vonHand = await t.token(["webhooks:verwalten", "kontakte:schreiben", "kontakte:lesen"]);
    const [app] =
      await t.sql`insert into mcp_oauth_clients (client_id, name, redirect_uris) values ('app-1', 'App', '{https://app.example.test/cb}') returning id`;
    await t.sql`insert into mcp_tokens (name, prefix, token_hash, scopes, expires_at, oauth_client_id, created_by, responsible_id)
      values ('App', 'OAuth', 'x', '{webhooks:verwalten,kontakte:lesen}', now() + interval '1 day', ${app!.id}, ${AKTEUR}, ${AKTEUR})`;
    const migration = readFileSync(new URL("../../../../drizzle-openbuch/api_0005_nach_pruefung.sql", import.meta.url), "utf8");
    const schritte = migration.match(/UPDATE mcp_tokens [^;]+;/g)!;
    expect(schritte).toHaveLength(2);
    // Zweimal: Ein Recht steht danach trotzdem nur einmal da
    for (const schritt of [...schritte, ...schritte]) await t.sql.unsafe(schritt);
    expect((await t.call(vonHand, "GET", "/token")).json.scopes.toSorted()).toEqual([
      "kontakte:bankdaten",
      "kontakte:lesen",
      "kontakte:schreiben",
      "webhooks:intern",
      "webhooks:verwalten",
    ]);
    expect((await t.sql`select scopes from mcp_tokens where oauth_client_id is not null`)[0]!.scopes).toEqual(["webhooks:verwalten", "kontakte:lesen"]);
  }, 60_000);

  it("steht 30 Tage vorher unter Fristen und meldet je Stufe und Ende einmal ein Ereignis", async () => {
    const id = await anlegen("2027-01-01T08:00:00Z");
    const { webhook } = await webhooks.createWebhook(AKTEUR, { url: "http://192.0.2.1/x", events: ["token.laeuft_ab"] });
    const frist = async (tag: string) => (await fristen.listFristen(tag)).filter((f) => f.id.startsWith("token-"));
    expect(await frist("2027-02-01")).toMatchObject([{ datum: "2027-04-01", art: "zugang", stufen: [30, 7], status: "offen" }]);
    expect(await frist("2027-04-20")).toEqual([]);

    const tage = ["2027-02-20", "2027-03-02", "2027-03-03", "2027-03-25", "2027-03-26"];
    const gemeldet: number[] = [];
    for (const tag of tage) gemeldet.push(await webhooks.tokenAblaufMelden(tag));
    expect(gemeldet).toEqual([0, 1, 0, 1, 0]);
    expect(await t.sql`select webhook_id, object_id from webhook_deliveries`).toEqual([1, 2].map(() => ({ webhook_id: webhook.id, object_id: id })));
    await mcp.renewMcpToken(AKTEUR, { id, until: "2027-06-30" }, new Date("2027-03-26T08:00:00Z"));
    expect(await webhooks.tokenAblaufMelden("2027-03-27")).toBe(0);
    expect(await webhooks.tokenAblaufMelden("2027-06-01")).toBe(1);
  }, 60_000);
});
