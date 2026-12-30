import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { AKTEUR, raeumen, testApi, testFirma, type TestApi } from "../api/openbuch/test-zugang.ts";
import type { AppFreigabe, TokenScope } from "./index.ts";

/* Apps anderer Anbieter per OAuth an der REST-API: eintragen, verbinden, erneuern, mehr Rechte verlangen, trennen */
const RUECK = "https://app.example.test/callback";

describe.skipIf(!testDatabaseUrl)("OAuth für Apps an der REST-API (Postgres)", () => {
  let t: TestApi;
  let mcp: typeof import("./index.ts");
  let adresse = 0;

  beforeAll(async () => {
    t = await testApi();
    mcp = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await t?.sql.end();
  });
  beforeEach(async () => {
    mcp.resetOAuthStateForTests();
    await raeumen(t.sql);
    await t.sql`delete from mcp_oauth_clients`;
    await testFirma(t.sql);
    await mcp.setMcpEnabled(AKTEUR, true);
  }, 120_000);

  async function post(pfad: "register" | "token" | "revoke", body: Record<string, unknown>) {
    const senden = { register: mcp.handleRegister, token: mcp.handleToken, revoke: mcp.handleRevoke }[pfad];
    const antwort = await senden(
      new Request(`http://localhost:3000/api/oauth/${pfad}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": `10.2.0.${++adresse % 250}` },
        body: JSON.stringify(body),
      }),
    );
    return { status: antwort.status, body: (await antwort.json()) as Record<string, string> };
  }

  const pkce = () => {
    const verifier = randomBytes(32).toString("base64url");
    return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
  };
  const anfrage = (clientId: string, scope: string, challenge: string) => ({
    response_type: "code",
    client_id: clientId,
    redirect_uri: RUECK,
    scope,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: "http://localhost:3000/api/v1",
  });
  const freigabe = (scopes: TokenScope[], rest: Partial<AppFreigabe> = {}): AppFreigabe => ({ scopes, finalizeSource: null, finalizeUnpaid: false, ...rest });

  /** Vom Klick auf „Verbinden“ bis zu den Tokens */
  async function verbinde(app: { clientId: string; secret: string }, scope: string, erlaubt: AppFreigabe) {
    const { verifier, challenge } = pkce();
    const inhaber = { id: AKTEUR, signedInAt: new Date() };
    const url = new URL(await mcp.decideAuthorization(anfrage(app.clientId, scope, challenge), inhaber, true, [], Date.now(), erlaubt));
    expect(url.origin + url.pathname).toBe(RUECK);
    const { status, body } = await post("token", {
      grant_type: "authorization_code",
      code: url.searchParams.get("code"),
      code_verifier: verifier,
      client_id: app.clientId,
      client_secret: app.secret,
      redirect_uri: RUECK,
    });
    expect(status, JSON.stringify(body)).toBe(200);
    return body;
  }

  it("verbindet eine eingetragene App mit genau den angehakten Rechten und erneuert ihren Zugang", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "Shop-Anbindung", redirectUri: RUECK });
    const [zeile] = await t.sql`select secret_hash from mcp_oauth_clients`;
    expect(zeile!.secret_hash).not.toBe(app.secret);
    const scope = "kontakte:lesen kontakte:schreiben rechnungen:entwuerfe offline_access";
    // Mehr als verlangt gibt es auch dann nicht, wenn die Zustimmung mehr nennt
    const erst = await verbinde(app, scope, freigabe(["kontakte:lesen", "rechnungen:entwuerfe", "belege:buchen"]));
    expect(erst.scope).toBe("kontakte:lesen rechnungen:entwuerfe");
    expect((await t.call(erst.access_token!, "GET", "/kontakte")).status).toBe(200);
    expect((await t.call(erst.access_token!, "POST", "/kontakte", { name: "Nordwerk GmbH" })).status).toBe(403);
    expect((await t.call(erst.access_token!, "GET", "/belege")).status).toBe(403);

    const anmeldung = { client_id: app.clientId, client_secret: app.secret };
    const zweit = await post("token", { grant_type: "refresh_token", refresh_token: erst.refresh_token, ...anmeldung });
    expect(zweit.body.scope).toBe("kontakte:lesen rechnungen:entwuerfe");
    expect((await t.call(erst.access_token!, "GET", "/kontakte")).status).toBe(401);
    expect((await t.call(zweit.body.access_token!, "GET", "/kontakte")).status).toBe(200);
    expect((await post("token", { grant_type: "refresh_token", refresh_token: zweit.body.refresh_token, client_id: app.clientId })).status).toBe(401);
    expect((await mcp.listOAuthApps()).apps).toMatchObject([{ name: "Shop-Anbindung", verbunden: true }]);
  }, 60_000);

  it("fragt neue Rechte wieder ab und ersetzt die Verbindung, ohne dass die alten Tokens weiter gelten", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "Shop-Anbindung", redirectUri: RUECK });
    const erst = await verbinde(app, "kontakte:lesen", freigabe(["kontakte:lesen"]));
    const mehr = "kontakte:lesen rechnungen:festschreiben";
    const check = await mcp.checkAuthorizeRequest(anfrage(app.clientId, mehr, pkce().challenge));
    if (check.kind !== "ok") throw new Error(check.kind);
    expect(await mcp.appAnfrage(check.client, check.rechte!)).toMatchObject({
      vonHand: true,
      verbunden: true,
      rechte: [
        { scope: "kontakte:lesen", neu: false, sofort: false },
        { scope: "rechnungen:festschreiben", neu: true, sofort: true },
      ],
    });
    const wahl: TokenScope[] = ["kontakte:lesen", "rechnungen:festschreiben"];
    await expect(verbinde(app, mehr, freigabe(wahl))).rejects.toThrow("Quelle");
    await expect(verbinde(app, mehr, freigabe(wahl, { finalizeSource: "unbekannt" }))).rejects.toThrow("unbekannt");
    const neu = await verbinde(app, mehr, freigabe(wahl, { finalizeSource: "*", finalizeUnpaid: true }));
    expect((await t.call(erst.access_token!, "GET", "/kontakte")).status).toBe(401);
    expect((await t.call(neu.access_token!, "GET", "/token")).json).toMatchObject({
      name: "Shop-Anbindung",
      scopes: mehr.split(" "),
      source: "*",
      unpaid: true,
    });
    // Das alte Refresh-Token ist nur ungültig, es beendet die neue Verbindung nicht
    const alt = await post("token", { grant_type: "refresh_token", refresh_token: erst.refresh_token, client_id: app.clientId, client_secret: app.secret });
    expect(alt.body.error).toBe("invalid_grant");
    expect((await t.call(neu.access_token!, "GET", "/kontakte")).status).toBe(200);
    expect(await mcp.listMcpTokens()).toHaveLength(1);
    expect((await t.sql`select action from token_events order by id`).slice(-4).map((z) => z.action)).toEqual([
      "App eingetragen",
      "verbunden",
      "neu verbunden",
      "unbezahlt-freigegeben",
    ]);
  }, 60_000);

  it("beendet die Verbindung, wenn ein Code oder ein älteres Refresh-Token noch einmal kommt", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "Shop-Anbindung", redirectUri: RUECK });
    const anmeldung = { client_id: app.clientId, client_secret: app.secret };
    const tauschen = (body: Record<string, unknown>) => post("token", { ...body, ...anmeldung });
    const { verifier, challenge } = pkce();
    const inhaber = { id: AKTEUR, signedInAt: new Date() };
    const adresse = await mcp.decideAuthorization(
      anfrage(app.clientId, "kontakte:lesen", challenge),
      inhaber,
      true,
      [],
      Date.now(),
      freigabe(["kontakte:lesen"]),
    );
    const einloesen = {
      grant_type: "authorization_code",
      code: new URL(adresse).searchParams.get("code"),
      code_verifier: verifier,
      redirect_uri: RUECK,
    };
    const erst = await tauschen(einloesen);
    expect((await t.call(erst.body.access_token!, "GET", "/kontakte")).status).toBe(200);
    expect((await tauschen(einloesen)).body.error).toBe("invalid_grant");
    expect((await t.call(erst.body.access_token!, "GET", "/kontakte")).status).toBe(401);

    const eins = await verbinde(app, "kontakte:lesen", freigabe(["kontakte:lesen"]));
    const erneuern = async (token: string) => (await tauschen({ grant_type: "refresh_token", refresh_token: token })).body;
    const zwei = await erneuern(eins.refresh_token!);
    const drei = await erneuern(zwei.refresh_token!);
    expect((await t.call(drei.access_token!, "GET", "/kontakte")).status).toBe(200);
    // Nicht das letzte, sondern das vorletzte: Auch daran erkennt OpenBuch eine Kopie
    expect((await erneuern(eins.refresh_token!)).error).toBe("invalid_grant");
    expect((await t.call(drei.access_token!, "GET", "/kontakte")).status).toBe(401);
    expect((await erneuern(drei.refresh_token!)).error).toBe("invalid_grant");
    expect((await t.sql`select action from token_events where action like 'widerrufen%' order by id`).map((z) => z.action)).toEqual([
      "widerrufen (Code doppelt benutzt)",
      "widerrufen (Refresh-Token doppelt benutzt)",
    ]);
  }, 60_000);

  it("verkleinert die Webhooks einer App mit ihren Rechten und löscht sie ohne das Recht dazu", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "Shop-Anbindung", redirectUri: RUECK });
    const alle = "webhooks:verwalten webhooks:intern kontakte:lesen angebote:lesen";
    const rechte = alle.split(" ") as TokenScope[];
    const erst = await verbinde(app, alle, freigabe(rechte));
    const webhook = { url: "http://192.0.2.1/x", events: ["kontakt.angelegt", "angebot.angelegt"] };
    expect((await t.call(erst.access_token!, "POST", "/webhooks", webhook)).status).toBe(201);
    await verbinde(app, alle, freigabe(["webhooks:verwalten", "kontakte:lesen"]));
    expect(await t.sql`select events, openbuch_eigenes_netz as netz from webhooks`).toEqual([{ events: ["kontakt.angelegt"], netz: false }]);
    await verbinde(app, alle, freigabe(["kontakte:lesen"]));
    expect(await t.sql`select id from webhooks`).toEqual([]);
  }, 60_000);

  it("lehnt unbekannte Rechte und fremde Rücksprungadressen ab, ein KI-Assistent bekommt nie Rechte der REST-API", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "App", redirectUri: RUECK });
    const { challenge } = pkce();
    const falsch = await mcp.checkAuthorizeRequest(anfrage(app.clientId, "kontakte:lesen kontakte:alles", challenge));
    expect(falsch.kind === "zurueck" && new URL(falsch.url).searchParams.get("error")).toBe("invalid_scope");
    const fremd = { ...anfrage(app.clientId, "kontakte:lesen", challenge), redirect_uri: "https://app.example.test/anders" };
    expect((await mcp.checkAuthorizeRequest(fremd)).kind).toBe("fehler");
    for (const scope of ["haben:lesen kontakte:schreiben", "adressbuch:lesen", ""]) {
      const check = await mcp.checkAuthorizeRequest(anfrage(app.clientId, scope, challenge));
      expect(check.kind === "ok" && check.rechte, scope).toBeNull();
    }
    await expect(verbinde(app, "kontakte:lesen", freigabe([]))).rejects.toThrow("mindestens ein Recht");
    for (const redirectUri of ["http://app.example.test/cb", "https://a:b@app.example.test/", "https://app.example.test/#x", "javascript:alert(1)"])
      await expect(mcp.createOAuthApp(AKTEUR, { name: "App", redirectUri }), redirectUri).rejects.toThrow("Rücksprungadresse");
  }, 60_000);

  it("lässt Apps sich nur mit Erlaubnis selbst anmelden und nennt der App ihre Rechte in den Metadaten", async () => {
    const melden = () => post("register", { redirect_uris: [RUECK], client_name: "Partner" });
    expect((await melden()).body.error).toBe("invalid_redirect_uri");
    await mcp.setAppsSelbstAnmelden(AKTEUR, true);
    const { status, body } = await melden();
    expect(status).toBe(201);
    await verbinde({ clientId: body.client_id!, secret: body.client_secret! }, "artikel:lesen", freigabe(["artikel:lesen"]));
    // Selbst angemeldete stehen bei den Verbindungen, nicht bei den eingetragenen Apps
    expect(await mcp.listOAuthApps()).toMatchObject({ apps: [], selbstAnmelden: true });
    const ressource = (await (await mcp.handleMetadata("resource", "api/v1")).json()) as { resource: string; scopes_supported: string[] };
    expect(ressource.resource).toBe("http://localhost:3000/api/v1");
    expect(ressource.scopes_supported).toContain("kontakte:lesen");
    expect(ressource.scopes_supported.filter((scope) => scope.startsWith("haben:"))).toEqual([]);
    expect((await t.call("hba_falsch", "GET", "/kontakte")).headers.get("www-authenticate")).toContain("oauth-protected-resource/api/v1");
    // Wieder aus: Die Verbindung bleibt, eine neue Anfrage dieser App nimmt OpenBuch nicht mehr an
    const anfragen = async () => (await mcp.checkAuthorizeRequest(anfrage(body.client_id!, "artikel:lesen", pkce().challenge))).kind;
    expect(await anfragen()).toBe("ok");
    await mcp.setAppsSelbstAnmelden(AKTEUR, false);
    expect(await anfragen()).toBe("fehler");
  }, 60_000);

  it("trennt sich auf Wunsch der App und sofort, wenn der Inhaber sie entfernt", async () => {
    const app = await mcp.createOAuthApp(AKTEUR, { name: "App", redirectUri: RUECK });
    const andere = await mcp.createOAuthApp(AKTEUR, { name: "Andere", redirectUri: RUECK });
    const anmeldung = { client_id: app.clientId, client_secret: app.secret };
    const erst = await verbinde(app, "artikel:lesen", freigabe(["artikel:lesen"]));
    // Eine fremde App trennt nichts; die Antwort verrät es nicht
    expect((await post("revoke", { token: erst.refresh_token, client_id: andere.clientId, client_secret: andere.secret })).status).toBe(200);
    expect((await t.call(erst.access_token!, "GET", "/artikel")).status).toBe(200);
    expect((await post("revoke", { token: erst.refresh_token, ...anmeldung })).status).toBe(200);
    expect((await t.call(erst.access_token!, "GET", "/artikel")).status).toBe(401);

    const zweit = await verbinde(app, "artikel:lesen", freigabe(["artikel:lesen"]));
    const apps = (await mcp.listOAuthApps()).apps;
    for (const { id } of apps) await mcp.deleteOAuthApp(AKTEUR, id);
    expect((await t.call(zweit.access_token!, "GET", "/artikel")).status).toBe(401);
    expect((await mcp.listOAuthApps()).apps).toEqual([]);
    expect((await mcp.checkAuthorizeRequest(anfrage(app.clientId, "artikel:lesen", pkce().challenge))).kind).toBe("fehler");
    // Mit früherer Verbindung bleibt der Eintrag für das Protokoll, ohne sie ist er weg
    expect(await t.sql`select name, cardinality(redirect_uris) as n from mcp_oauth_clients`).toEqual([{ name: "App", n: 0 }]);
  }, 60_000);
});
