import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { connect, loadOAuthModules } from "../mcp/test-oauth.ts";
import { appModule, erneuere, person, rufe, token, verbinde } from "./test-app.ts";

/* Refresh-Token der OpenBuch-App: Ging eine Antwort unterwegs verloren, gilt das vorige noch kurz; sonst bleibt es so streng wie bei jeder App */

describe.skipIf(!testDatabaseUrl)("Erneuern der OpenBuch-App (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;
  const in9Minuten = () => new Date(Date.now() + 9 * 60_000);
  const in11Minuten = () => new Date(Date.now() + 11 * 60_000);

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
    await loadOAuthModules();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    m.mcp.resetOAuthStateForTests();
    await leeren(sql)`truncate openbuch_app_einstellung, openbuch_app_geraete, mcp_tokens, mcp_oauth_clients, "user", company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await sql`insert into "user" (id, name, email, role) values ('test-user', 'Ina', 'ina@example.test', 'inhaber')`;
    await m.geraete.erlaubeApp("test-user", true);
  });
  const neu = async () => verbinde(await person("test-user", "inhaber"));
  const lebt = async (access: unknown) => (await rufe("verbindung", String(access))).status === 200;

  it("tauscht beide Tokens; die alten gelten nicht mehr", async () => {
    const start = await neu();
    const { status, body } = await erneuere(start.refresh);
    expect([status, body.expires_in, body.token_type]).toEqual([200, 3600, "Bearer"]);
    expect([await lebt(start.access), await lebt(body.access_token)]).toEqual([false, true]);
  });

  it("nach verlorener Antwort gilt das vorige noch einmal, auch zweimal hintereinander, und das verlorene Paar ist tot", async () => {
    const start = await neu();
    const verloren = await erneuere(start.refresh);
    const auchVerloren = await erneuere(start.refresh, in9Minuten());
    const gut = await erneuere(start.refresh, in9Minuten());
    expect([verloren.status, auchVerloren.status, gut.status]).toEqual([200, 200, 200]);
    expect([await lebt(verloren.body.access_token), await lebt(auchVerloren.body.access_token), await lebt(gut.body.access_token)]).toEqual([
      false,
      false,
      true,
    ]);
    // Taucht das verlorene Paar doch noch auf, hat es jemand anderes: Dann endet die Verbindung
    expect((await erneuere(String(verloren.body.refresh_token))).status).toBe(400);
    expect(await lebt(gut.body.access_token)).toBe(false);
  });

  it("nicht mehr, sobald ein Token aus der Antwort benutzt ist", async () => {
    const start = await neu();
    const { body } = await erneuere(start.refresh);
    expect(await lebt(body.access_token)).toBe(true);
    expect((await erneuere(start.refresh)).body.error).toBe("invalid_grant");
    expect(await lebt(body.access_token)).toBe(false);
  });

  it("nicht nach zehn Minuten, auch nicht durch Wiederholen, und nie ein älteres", async () => {
    const start = await neu();
    await erneuere(start.refresh);
    expect((await erneuere(start.refresh, in9Minuten())).status).toBe(200);
    expect((await erneuere(start.refresh, in11Minuten())).status).toBe(400);
    const zweites = await neu();
    const einmal = await erneuere(zweites.refresh);
    const nochmal = await erneuere(String(einmal.body.refresh_token));
    expect((await erneuere(zweites.refresh)).status).toBe(400);
    expect(await lebt(nochmal.body.access_token)).toBe(false);
  });

  it("zwei gleichzeitige Anfragen lassen genau ein gültiges Paar zurück", async () => {
    const start = await neu();
    const beide = await Promise.all([erneuere(start.refresh), erneuere(start.refresh)]);
    expect(beide.map(({ status }) => status)).toEqual([200, 200]);
    const [zeile] = await sql`select refresh_hash from mcp_tokens where id = ${start.id}`;
    const { hashSecret } = await import("../mcp/oauth-clients.ts");
    expect(beide.filter(({ body }) => hashSecret(String(body.refresh_token)) === zeile!.refresh_hash)).toHaveLength(1);
  });

  it("für jede andere Verbindung bleibt es streng: Ein altes Refresh-Token beendet sie", async () => {
    await m.mcp.setMcpEnabled("test-user", true);
    const claude = await connect();
    const form = { grant_type: "refresh_token", refresh_token: claude.refresh_token, client_id: claude.clientId };
    expect((await token(form)).status).toBe(200);
    expect((await token(form)).body.error).toBe("invalid_grant");
    expect(await sql`select 1 from mcp_tokens where revoked_at is null`).toHaveLength(0);
    // Ein fremder Client kommt mit dem Token der App nicht weiter
    const start = await neu();
    expect((await token({ ...form, refresh_token: start.refresh })).status).toBe(400);
    expect(await lebt(start.access)).toBe(true);
  });
});
