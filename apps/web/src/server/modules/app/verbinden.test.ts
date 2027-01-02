import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type postgres from "postgres";
import { APP_CLIENT_ID, APP_REDIRECT } from "../../../openbuch/app/vertrag.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { loadOAuthModules, rpc } from "../mcp/test-oauth.ts";
import { anfrage, appModule, erneuere, person, pkce, rufe, token, verbinde, widerrufe } from "./test-app.ts";

/* OpenBuch-App verbinden, erneuern, trennen: wer darf, was gespeichert wird und wann eine Verbindung tot ist. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("OpenBuch-App verbinden (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    m.mcp.resetOAuthStateForTests();
    await leeren(sql)`truncate openbuch_app_einstellung, openbuch_app_geraete, mcp_tokens, mcp_oauth_clients, openbuch_rechte, "user", company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await sql`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber'), ('mia', 'Mia', 'mia@example.test', 'mitarbeiter'),
      ('stb', 'Sven', 'sven@example.test', 'steuerberatung')`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('mia', 'belege', 'bearbeiten')`;
    await m.geraete.erlaubeApp("ina", true);
  });

  const ereignisse = async () => (await sql`select actor, action, responsible_id from token_events order by at, id`).map((e) => `${e.actor}: ${e.action}`);

  it("ist ab Werk aus, auch mit eingeschalteter API, und das sagt jede Stelle", async () => {
    await sql`delete from openbuch_app_einstellung`;
    await m.mcp.setMcpEnabled("ina", true);
    expect((await rufe("info", null)).json).toEqual({
      produkt: "openbuch",
      version: expect.stringMatching(/^\d+\.\d+\.\d+/),
      schnittstelle: 1,
      verbinden: false,
    });
    const { challenge } = pkce();
    await expect(m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", await person("ina", "inhaber"), true)).rejects.toThrow(/nicht erlaubt/);
    await m.geraete.erlaubeApp("ina", true);
    expect((await rufe("info", null)).json.verbinden).toBe(true);
  });

  it("verbindet auch ohne API-Zugang, für jede Rolle mit genau deren Rechten, und speichert nur Hashes", async () => {
    const ina = await verbinde(await person("ina", "inhaber"));
    expect(ina.scope).toBe("belege:anlegen uebersicht:lesen app:sitzung app:mitteilungen");
    expect((await verbinde(await person("mia", "mitarbeiter"), "Pixel")).scope).toBe("belege:anlegen app:sitzung app:mitteilungen");
    expect((await verbinde(await person("stb", "steuerberatung"), "Tablet")).scope).toBe("uebersicht:lesen app:sitzung");
    const gespeichert = JSON.stringify([
      await sql`select * from mcp_tokens`,
      await sql`select * from openbuch_app_geraete`,
      await sql`select * from audit_log`,
    ]);
    for (const geheim of [ina.access, ina.refresh]) expect(gespeichert).not.toContain(geheim);
    expect((await rufe("verbindung", ina.access)).json).toEqual({ firma: "Testfirma", person: "Ina", geraet: "iPhone von Ina", seit: expect.any(String) });
    expect(await ereignisse()).toEqual(["ina: App verbunden: iPhone von Ina", "mia: App verbunden: Pixel", "stb: App verbunden: Tablet"]);
    // Die Geräte stehen nicht zwischen den API-Tokens, und niemand übernimmt eines
    expect(await m.mcp.listMcpTokens()).toEqual([]);
    await expect(m.mcp.reactivateMcpToken("ina", ina.id)).rejects.toThrow(/Nur ein deaktivierter/);
  });

  it("nur ihre eine Rücksprungadresse, mit PKCE, und nie über die allgemeine Zustimmung", async () => {
    const { challenge } = pkce();
    for (const redirect_uri of [
      "https://boese.example/",
      "de.codext.openbuch://verbunden/x",
      "de.codext.openbuch://verbunden?x=1",
      "http://localhost/",
      "andere.app://verbunden",
    ])
      expect(await m.mcp.pruefeAppAnfrage(anfrage(challenge, { redirect_uri })), redirect_uri).toMatchObject({ kind: "fehler" });
    expect(await m.mcp.pruefeAppAnfrage(anfrage(challenge, { code_challenge_method: "plain" }))).toMatchObject({ kind: "zurueck" });
    expect(await m.mcp.pruefeAppAnfrage(anfrage(challenge, { scope: "belege:anlegen haben:lesen" }))).toMatchObject({
      kind: "zurueck",
      url: expect.stringContaining("invalid_scope"),
    });
    await m.mcp.setMcpEnabled("ina", true);
    await expect(m.mcp.decideAuthorization(anfrage(challenge), { id: "ina", signedInAt: new Date() }, true)).rejects.toThrow(/eigenen Seite/);
    // Das eigene Schema bleibt der App vorbehalten
    const fremd = await m.mcp.createOAuthApp("ina", { name: "Shop", redirectUri: "https://shop.example.test/zurueck" });
    await sql`update mcp_oauth_clients set redirect_uris = array[${APP_REDIRECT}] where client_id = ${fremd.clientId}`;
    expect(await m.mcp.checkAuthorizeRequest(anfrage(challenge, { client_id: fremd.clientId }))).toMatchObject({ kind: "fehler" });
  });

  it("verbindet nur nach frischer Anmeldung im Browser, und der Code gilt einmal", async () => {
    const { verifier, challenge } = pkce();
    const alt = await person("ina", "inhaber", { signedInAt: new Date(Date.now() - 6 * 60_000) });
    await expect(m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", alt, true)).rejects.toThrow(/erneut/);
    await expect(m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", await person("ina", "inhaber", { inApp: true }), true)).rejects.toThrow(/erneut/);
    const abgelehnt = await m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", alt, false);
    expect(new URL(abgelehnt).searchParams.get("error")).toBe("access_denied");

    const code = new URL(await m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", await person("ina", "inhaber"), true)).searchParams.get("code")!;
    const form = { grant_type: "authorization_code", code, client_id: APP_CLIENT_ID, redirect_uri: APP_REDIRECT };
    expect((await token({ ...form, code_verifier: pkce().verifier })).body.error).toBe("invalid_grant");
    const zweiter = new URL(await m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", await person("ina", "inhaber"), true)).searchParams.get("code")!;
    const erste = await token({ ...form, code: zweiter, code_verifier: verifier });
    expect(erste.status).toBe(200);
    // Ein zweites Mal eingelöst, hat ihn jemand kopiert: Dann endet auch, was daraus entstand
    expect((await token({ ...form, code: zweiter, code_verifier: verifier })).status).toBe(400);
    expect((await rufe("verbindung", String(erste.body.access_token))).status).toBe(401);
  });

  it("sperrt jemand zwischen Zustimmung und Einlösen die Person, entsteht keine Verbindung", async () => {
    const { verifier, challenge } = pkce();
    const code = new URL(await m.mcp.entscheideAppAnfrage(anfrage(challenge), "Pixel", await person("mia", "mitarbeiter"), true)).searchParams.get("code")!;
    await sql`update "user" set locked_at = now() where id = 'mia'`;
    const { status } = await token({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: APP_CLIENT_ID, redirect_uri: APP_REDIRECT });
    expect(status).toBe(400);
    expect(await sql`select 1 from mcp_tokens`).toHaveLength(0);
    expect(await sql`select 1 from openbuch_app_geraete`).toHaveLength(0);
  });

  it("getrennt heißt sofort tot: von der App, von der Person und mit neuem Passwort", async () => {
    const wer = await person("mia", "mitarbeiter");
    const [erstes, zweites, drittes] = [await verbinde(wer, "Erstes"), await verbinde(wer, "Zweites"), await verbinde(wer, "Drittes")];
    expect((await rufe("trennen", erstes.access)).status).toBe(204);
    await m.geraete.trenneGeraet("mia", zweites.id);
    for (const { access, refresh } of [erstes, zweites]) {
      expect((await rufe("verbindung", access)).status).toBe(401);
      expect((await erneuere(refresh)).body.error).toBe("invalid_grant");
    }
    expect((await m.geraete.geraeteDerPerson("mia")).map(({ geraet }) => geraet)).toEqual(["Drittes"]);
    const { withActor } = await import("../../db/actor.ts");
    const { vertrauenBeenden } = await import("../../vertrauter-browser.ts");
    await withActor("mia", (tx) => vertrauenBeenden(tx, "mia"));
    expect((await rufe("verbindung", drittes.access)).status).toBe(401);
    expect((await erneuere(drittes.refresh)).status).toBe(400);
    expect(await ereignisse()).toEqual(
      expect.arrayContaining(["mia: App getrennt: Erstes", "mia: App getrennt: Zweites", "system:app: App getrennt: Drittes"]),
    );
    const protokoll =
      await sql`select action, count(*)::int as n from audit_log where table_name = 'openbuch_app_geraete' and coalesce(new_value, old_value) ->> 'user_id' = 'mia'
      and at > now() - interval '5 minutes' group by action order by action`;
    expect(protokoll.map(({ action }) => action)).toEqual(["DELETE", "INSERT"]);
  });

  it("gesperrt oder entfernt: das Gerät ist sofort weg und kommt mit dem Freigeben nicht wieder", async () => {
    const { lockAccount, unlockAccount, removeAccount } = await import("../zugang/index.ts");
    const mia = await verbinde(await person("mia", "mitarbeiter"));
    await lockAccount("ina", "mia");
    expect((await rufe("verbindung", mia.access)).status).toBe(401);
    await unlockAccount("ina", "mia");
    expect((await rufe("verbindung", mia.access)).status).toBe(401);
    expect((await erneuere(mia.refresh)).status).toBe(400);
    const neu = await verbinde(await person("mia", "mitarbeiter"));
    await removeAccount("ina", "mia");
    expect((await rufe("verbindung", neu.access)).status).toBe(401);
    expect(await sql`select 1 from openbuch_app_geraete`).toHaveLength(0);
  });

  it("schaltet der Inhaber die App aus, bekommt sie 403 statt 401, behält ihre Verbindung und kann sich trotzdem abmelden", async () => {
    const ina = await verbinde(await person("ina", "inhaber"));
    await m.geraete.erlaubeApp("ina", false);
    for (const weg of ["sitzung", "kennzahlen", "mitteilungen", "verbindung"] as const)
      expect(await rufe(weg, ina.access), weg).toMatchObject({ status: 403, json: { error: { code: "forbidden" } } });
    expect(await erneuere(ina.refresh)).toMatchObject({ status: 403, body: { error: "forbidden" } });
    const { handleApiRequest } = await import("../api/index.ts");
    const hochladen = () =>
      handleApiRequest(
        new Request("http://localhost:3000/api/v1/belege", { method: "POST", headers: { authorization: `Bearer ${ina.access}` }, body: new FormData() }),
      );
    expect((await hochladen()).status).toBe(403);
    await m.geraete.erlaubeApp("ina", true);
    expect((await rufe("verbindung", ina.access)).status).toBe(200);
    expect((await hochladen()).status).toBe(400);
    await m.geraete.erlaubeApp("ina", false);
    expect((await rufe("trennen", ina.access)).status).toBe(204);
    await m.geraete.erlaubeApp("ina", true);
    expect((await rufe("verbindung", ina.access)).status).toBe(401);
  });

  it("lange ausgeschaltet gilt nur noch das Refresh-Token, und auch damit meldet sich die App ab", async () => {
    const ina = await verbinde(await person("ina", "inhaber"));
    await m.geraete.erlaubeApp("ina", false);
    await sql`update mcp_tokens set access_expires_at = now() - interval '1 minute'`;
    expect((await rufe("trennen", ina.access)).status).toBe(401);
    expect((await widerrufe(ina.refresh)).status).toBe(200);
    await m.geraete.erlaubeApp("ina", true);
    expect((await erneuere(ina.refresh)).status).toBe(400);
    expect(await m.geraete.geraeteDerFirma()).toEqual([]);
  });

  it("ging die Antwort mit dem neuen Refresh-Token verloren, meldet sich die App mit dem vorigen ab", async () => {
    const [ina, mia] = [await verbinde(await person("ina", "inhaber")), await verbinde(await person("mia", "mitarbeiter"))];
    const verloren = await erneuere(ina.refresh);
    await m.geraete.erlaubeApp("ina", false);
    expect((await widerrufe(ina.refresh)).status).toBe(200);
    await m.geraete.erlaubeApp("ina", true);
    for (const refresh of [ina.refresh, String(verloren.body.refresh_token)]) expect((await erneuere(refresh)).status).toBe(400);
    expect((await m.geraete.geraeteDerFirma()).map(({ id }) => id)).toEqual([mia.id]);
  });

  it("nennt in jeder Antwort der Zustimmung den Server, auch bei Fehlern (RFC 9207)", async () => {
    const { challenge } = pkce();
    const wer = await person("ina", "inhaber");
    await m.mcp.setMcpEnabled("ina", true);
    const { clientId } = await m.mcp.createOAuthApp("ina", { name: "Shop", redirectUri: "https://shop.example.test/zurueck" });
    const fremd = anfrage(challenge, { client_id: clientId, redirect_uri: "https://shop.example.test/zurueck", scope: "kontakte:lesen" });
    const inhaberin = { id: "ina", signedInAt: new Date() };
    const ziel = (check: { kind: string; url?: string }) => check.url!;
    const antworten = {
      zugestimmt: await m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", wer, true),
      abgelehnt: await m.mcp.entscheideAppAnfrage(anfrage(challenge), "iPhone", wer, false),
      "unbekanntes Recht": ziel((await m.mcp.pruefeAppAnfrage(anfrage(challenge, { scope: "x" }))) as never),
      "ohne PKCE": ziel((await m.mcp.pruefeAppAnfrage(anfrage(challenge, { code_challenge_method: "plain" }))) as never),
      "fremde App, abgelehnt": await m.mcp.decideAuthorization(fremd, inhaberin, false),
      "fremde App, falsche Art": ziel((await m.mcp.checkAuthorizeRequest({ ...fremd, response_type: "token" })) as never),
      "fremde App, unbekanntes Recht": ziel((await m.mcp.checkAuthorizeRequest({ ...fremd, scope: "kontakte:lesen kontakte:x" })) as never),
    };
    for (const [fall, url] of Object.entries(antworten)) expect(new URL(url).searchParams.getAll("iss"), fall).toEqual(["http://localhost:3000"]);
  });

  it("an der REST-API gibt es nur Belege, an /api/mcp nichts", async () => {
    await m.mcp.setMcpEnabled("ina", true);
    const ina = await verbinde(await person("ina", "inhaber"));
    const { handleApiRequest } = await import("../api/index.ts");
    const hole = async (pfad: string) =>
      (await handleApiRequest(new Request(`http://localhost:3000/api/v1${pfad}`, { headers: { authorization: `Bearer ${ina.access}` } }))).status;
    expect(await hole("/belege")).toBe(200);
    for (const pfad of ["/uebersicht", "/offene-posten", "/rechnungen", "/kontakte"]) expect(await hole(pfad), pfad).toBe(403);
    await loadOAuthModules();
    expect((await rpc(ina.access)).status).toBe(403);
  });
});
