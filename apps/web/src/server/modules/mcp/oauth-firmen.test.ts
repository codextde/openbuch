import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { actor, approve, CLAUDE, connect, headers, loadOAuthModules, pkce, register, rpc, token } from "./test-oauth.ts";

/* KI-Assistenten und Partner-Apps gehören zu der Firma, in der sie verbunden sind: Client, Code, Tokens, Bremse und Rücksprung */

describe.skipIf(!testDatabaseUrl)("OAuth mit mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("../../firmen/kontext.ts");
  let mcp: typeof import("./index.ts");

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);
  const refresh = (refresh_token: string, client_id: string) => token({ grant_type: "refresh_token", refresh_token, client_id });

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values (${actor}, 'Ina', 'ina@example.com', 'inhaber')`;
    test = await zweiteFirma(haupt);
    await test.zweite`insert into company (id, name) values (1, 'Zweite UG') on conflict (id) do nothing`;
    kontext = await import("../../firmen/kontext.ts");
    const { personEintragen } = await import("../../firmen/zugang.ts");
    await in2(() => personEintragen(actor, { id: actor, name: "Ina", email: "ina@example.com" }, "inhaber"));
    ({ mcp } = await loadOAuthModules());
    for (const hier of [in1, in2]) await hier(() => mcp.setMcpEnabled(actor, true));
  });
  beforeEach(() => {
    for (const hier of [in1, in2]) hier(() => mcp.resetOAuthStateForTests());
  });
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  it("eine Verbindung öffnet nur ihre Firma, auch wenn die andere denselben Client kennt", async () => {
    const zweite = await in2(connect);
    expect((await in2(() => rpc(zweite.access_token))).status).toBe(200);
    expect((await in1(() => rpc(zweite.access_token))).status).toBe(401);
    expect((await in1(() => refresh(zweite.refresh_token, zweite.clientId))).body.error).toBe("invalid_client");
    await haupt`insert into mcp_oauth_clients (client_id, name, redirect_uris) values (${zweite.clientId}, 'Claude', array[${CLAUDE}])`;
    expect((await in1(() => refresh(zweite.refresh_token, zweite.clientId))).body.error).toBe("invalid_grant");
    expect((await in2(() => refresh(zweite.refresh_token, zweite.clientId))).status).toBe(200);
  });

  it("ein Code gilt nur in der Firma, in der zugestimmt wurde, und der Rücksprung nennt sie", async () => {
    const { body: client } = await in2(() => register({ redirect_uris: [CLAUDE], token_endpoint_auth_method: "none" }));
    await haupt`insert into mcp_oauth_clients (client_id, name, redirect_uris) values (${client.client_id!}, 'Claude', array[${CLAUDE}])`;
    const { verifier, challenge } = pkce();
    const code = await in2(() => approve(client.client_id!, challenge));
    const einloesen = () => token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: client.client_id!, redirect_uri: CLAUDE });
    expect((await in1(einloesen)).body.error).toBe("invalid_grant");
    expect((await in2(einloesen)).status).toBe(200);
    const params = { response_type: "code", client_id: client.client_id!, redirect_uri: CLAUDE, code_challenge: challenge, code_challenge_method: "S256" };
    const zurueck = await kontext.inFirma(ZWEITE, () => mcp.decideAuthorization(params, { id: actor, signedInAt: new Date() }, true), "/f/zweite");
    expect(new URL(new URL(zurueck).searchParams.get("iss")!).pathname).toBe("/f/zweite");
  });

  it("ein doppelt benutztes Refresh-Token beendet nur die Verbindung seiner Firma", async () => {
    const [erste, zweite] = [await in1(connect), await in2(connect)];
    expect((await in2(() => refresh(zweite.refresh_token, zweite.clientId))).status).toBe(200);
    expect(await haupt`select 1 from mcp_used_refresh_tokens`).toHaveLength(0);
    expect((await in2(() => refresh(zweite.refresh_token, zweite.clientId))).body.error).toBe("invalid_grant");
    const offen = (sql: postgres.Sql, clientId: string) =>
      sql`select 1 from mcp_tokens t join mcp_oauth_clients c on c.id = t.oauth_client_id where c.client_id = ${clientId} and t.revoked_at is null`;
    expect(await offen(test.zweite, zweite.clientId)).toHaveLength(0);
    expect(await offen(haupt, erste.clientId)).toHaveLength(1);
  });

  it("Bremse und erlaubte Rücksprünge gelten je Firma", async () => {
    const [von, client] = [headers(), { redirect_uris: [CLAUDE] }];
    for (const _ of Array.from({ length: 10 })) expect((await in2(() => register(client, von))).status).toBe(201);
    expect((await in2(() => register(client, von))).status).toBe(429);
    expect((await in1(() => register(client, von))).status).toBe(201);

    await test.zweite`update company set openbuch_apps_selbst = true`;
    const app = { redirect_uris: ["https://app.example.com/zurueck"] };
    expect((await in2(() => register(app))).status).toBe(201);
    expect((await in1(() => register(app))).body.error).toBe("invalid_redirect_uri");
  });
});
