import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cookieOf, ssoTestEnv, startTestProvider, type TestProvider } from "../../sso-test-provider.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { angemeldet, appModule, erneuere, oeffne, rufe, verbinde, webAnsicht } from "./test-app.ts";

/* OpenBuch-App im SSO-Modus: Anmelden geht nur beim Anbieter, und dessen letztes Wort entscheidet, wie lange ein Gerät gilt. Alle Daten sind erfunden */

describe.skipIf(!testDatabaseUrl)("OpenBuch-App im SSO-Modus (Postgres)", () => {
  // let: entsteht erst mit Anbieter und Datenbank
  let sql: postgres.Sql;
  let provider: TestProvider;
  let m: Awaited<ReturnType<typeof appModule>>;
  let auth: typeof import("../../auth.ts");
  // let: je Anfrage eine eigene Adresse
  let client = 0;

  const anfrage = (pfad: string, cookie = "", body?: unknown) =>
    auth.handleAuth(
      new Request(`http://localhost:3000/api/auth${pfad}`, {
        method: body ? "POST" : "GET",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": `10.6.0.${++client % 250}`, "content-type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  async function anmelden(sub: string, groups: string[], email = `${sub}@example.test`): Promise<string> {
    const beginn = await anfrage("/sign-in/social", "", { provider: "oidc", callbackURL: "/" });
    const url = new URL((await beginn.json()).url);
    const code = provider.issue(url, { sub, email, groups });
    return cookieOf((await anfrage(`/callback/oidc?code=${code}&state=${url.searchParams.get("state")}`, cookieOf(beginn.headers))).headers);
  }
  const mitGeraet = async (sub: string, groups: string[]) => {
    const wer = (await angemeldet(await anmelden(sub, groups)))!;
    const [offen] = await sql`select id from session where user_id = ${wer.id} and login_method is distinct from 'app' order by created_at desc limit 1`;
    return { ...(await verbinde({ ...wer, stark: wer.stark === true, inApp: wer.inApp === true, sitzung: offen!.id as string })), userId: wer.id };
  };
  const bestaetigtVor = (userId: string, abstand: string) => sql`update sso_roles set confirmed_at = now() - ${abstand}::interval where user_id = ${userId}`;

  beforeAll(async () => {
    provider = await startTestProvider();
    Object.assign(process.env, ssoTestEnv(provider.issuer));
    sql = await setupTestDb();
    m = await appModule();
    auth = await import("../../auth.ts");
    await sql`insert into company (id, name) values (1, 'Testfirma') on conflict do nothing`;
    await anmelden("ina", ["haben-inhaber"]);
    await m.geraete.erlaubeApp("ina", true);
  }, 120_000);
  afterAll(async () => {
    await provider?.close();
    await sql?.end();
  });

  it("verbindet nach der Anmeldung beim Anbieter und öffnet die Web-Ansicht mit der bestätigten Rolle", async () => {
    const ina = await mitGeraet("ina", ["haben-inhaber"]);
    const { cookie } = await webAnsicht(ina.access);
    expect(await angemeldet(cookie)).toMatchObject({ id: ina.userId, konto: "inhaber", inApp: true, stark: true });
    // Auch hier ändert die Web-Ansicht nichts an der Anmeldung
    expect((await anfrage("/list-sessions", cookie)).status).toBe(403);
  });

  it("zwölf Stunden nach der letzten Bestätigung verlangt die Web-Ansicht eine neue Anmeldung, nach 30 Tagen auch das Gerät", async () => {
    const ina = await mitGeraet("ina", ["haben-inhaber"]);
    const { cookie } = await webAnsicht(ina.access);
    const offen = (await rufe("sitzung", ina.access)).json.url;
    await bestaetigtVor(ina.userId, "13 hours");
    expect((await oeffne(offen)).status).toBe(401);
    expect(await rufe("sitzung", ina.access)).toMatchObject({ status: 403, json: { error: { code: "anmeldung_noetig" } } });
    expect((await rufe("kennzahlen", ina.access)).status).toBe(200);
    // Die laufende Sitzung endet mit der Frist, die sie mitbekommen hat
    await sql`update session set sso_expires_at = now() - interval '1 second' where login_method = 'app'`;
    expect(await angemeldet(cookie)).toBeNull();
    await bestaetigtVor(ina.userId, "31 days");
    expect((await rufe("kennzahlen", ina.access)).status).toBe(401);
    expect((await erneuere(ina.refresh)).status).toBe(400);
  });

  it("eine weitere Anmeldung trennt die Geräte von Zugängen ohne Inhaberrolle nicht", async () => {
    const stb = await mitGeraet("kanzlei", ["haben-steuerberatung"]);
    await anmelden("kanzlei", ["haben-steuerberatung"]);
    expect((await rufe("verbindung", stb.access)).status).toBe(200);
  });

  it("eine andere Rolle trennt das Gerät wie die Sitzungen, und wer beim Anbieter keine Gruppe mehr hat, verliert es sofort", async () => {
    const max = await mitGeraet("max", ["haben-inhaber"]);
    const { cookie } = await webAnsicht(max.access);
    await anmelden("max", ["haben-steuerberatung"]);
    expect(await angemeldet(cookie)).toBeNull();
    expect((await rufe("verbindung", max.access)).status).toBe(401);
    const neu = await mitGeraet("max", ["haben-steuerberatung"]);
    expect((await rufe("mitteilungen", neu.access)).status).toBe(403);
    await anmelden("max", ["familie"]);
    expect((await rufe("verbindung", neu.access)).status).toBe(401);
    expect(await sql`select 1 from openbuch_app_geraete where user_id = ${max.userId}`).toHaveLength(0);
    await anmelden("max", ["haben-steuerberatung"]);
    expect((await rufe("verbindung", neu.access)).status).toBe(401);
  });

  it("ersetzt der Betreiber die Identität, lebt das Gerät der alten mit der Anmeldung der neuen nicht wieder auf", async () => {
    const leo = await mitGeraet("leo", ["haben-inhaber"]);
    const { ssoTakeover } = await import("../../db/sso-uebernahme.ts");
    const antrag = { userId: leo.userId, issuer: provider.issuer, subject: "leo-neu", apply: true, replace: true };
    expect(await ssoTakeover(sql, antrag, provider.issuer)).toMatchObject({ ok: true, applied: true });
    await anmelden("leo-neu", ["haben-inhaber"], "leo@example.test");
    expect((await rufe("verbindung", leo.access)).status).toBe(401);
    expect((await erneuere(leo.refresh)).status).toBe(400);
  });

  it("ein Gerät aus der anderen Betriebsart gilt nicht, und der Start räumt es weg", async () => {
    const ohneSso = () => sql`update openbuch_app_geraete set oidc_issuer = null where user_id = ${ina.userId}`;
    const ina = await mitGeraet("ina", ["haben-inhaber"]);
    await ohneSso();
    expect((await rufe("verbindung", ina.access)).status).toBe(401);
    const bleibt = await mitGeraet("kanzlei", ["haben-steuerberatung"]);
    await mitGeraet("ina", ["haben-inhaber"]);
    await ohneSso();
    const { discardForeignSessions } = await import("../../sso-mode.ts");
    await discardForeignSessions();
    expect(await sql`select 1 from openbuch_app_geraete where user_id = ${ina.userId}`).toHaveLength(0);
    expect((await rufe("verbindung", bleibt.access)).status).toBe(200);
  });
});
