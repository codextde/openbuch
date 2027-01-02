import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cookieOf } from "../../sso-test-provider.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { angemeldet, appModule, erneuere, KENNUNG, oeffne, person, rufe, verbinde, webAnsicht, ZUSTIMMUNG } from "./test-app.ts";

/* Web-Ansicht der OpenBuch-App: Einmalcode, Sitzung, App-Sperre und was eine solche Sitzung nicht darf. Alle Daten sind erfunden */

const PASSWORT = "sommer-regen-dach-lampe";

describe.skipIf(!testDatabaseUrl)("Web-Ansicht der OpenBuch-App (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;
  let auth: typeof import("../../auth.ts");
  // let: je Anfrage eine eigene Adresse
  let client = 0;

  const anfrageAuth = (pfad: string, cookie: string, body?: unknown) =>
    auth.handleAuth(
      new Request(`http://localhost:3000/api/auth${pfad}`, {
        method: body ? "POST" : "GET",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": `10.8.0.${++client % 250}`, "content-type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const imBrowser = async () => cookieOf((await anfrageAuth("/sign-in/email", "", { email: "ina@example.test", password: PASSWORT })).headers);
  const sitzungen = () => sql`select id, token, login_method, user_id from session where id not like ${`${ZUSTIMMUNG}%`} order by created_at`;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
    auth = await import("../../auth.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    m.mcp.resetOAuthStateForTests();
    await leeren(
      sql,
    )`truncate openbuch_app_sperren, openbuch_app_einstellung, openbuch_app_geraete, mcp_tokens, mcp_oauth_clients, openbuch_rechte, user_logins,
      openbuch_anmeldungen, "user", company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await sql`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber'), ('mia', 'Mia', 'mia@example.test', 'mitarbeiter')`;
    await sql`insert into account (id, account_id, provider_id, user_id, password) values ('ina-pw', 'ina', 'credential', 'ina', ${await hashPassword(PASSWORT)})`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('mia', 'belege', 'bearbeiten')`;
    await m.geraete.erlaubeApp("ina", true);
  });

  it("öffnet genau die Person des Tokens mit ihren Rechten und führt zur gewünschten Seite", async () => {
    const mia = await verbinde(await person("mia", "mitarbeiter"));
    const { status, ziel, cookie, setCookie, antwort } = await webAnsicht(mia.access, "/belege?status=neu");
    expect([status, ziel]).toEqual([303, "/belege?status=neu"]);
    expect(setCookie).toMatch(/; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax$/);
    expect([antwort.headers.get("cache-control"), antwort.headers.get("referrer-policy")]).toEqual(["no-store", "no-referrer"]);
    expect(await angemeldet(cookie)).toMatchObject({ id: "mia", konto: "mitarbeiter", rechte: { belege: "bearbeiten" }, inApp: true });
    // Ohne Firma, etwa zum Wechseln, gilt sie nicht, und unter „Offene Sitzungen“ steht das Gerät statt ihrer
    expect(await m.rollen.angemeldetePerson(new Headers({ cookie }))).toBeNull();
    const { meineSitzungen } = await import("../konto/index.ts");
    expect((await meineSitzungen("mia", "")).sitzungen.filter(({ id }) => !id.startsWith(ZUSTIMMUNG))).toEqual([]);
  });

  it("der Code gilt einmal, 60 Sekunden, nur der letzte und steht nur als Hash in der Datenbank", async () => {
    const { access, id } = await verbinde(await person("ina", "inhaber"));
    const { json } = await rufe("sitzung", access);
    const code = new URL(json.url).searchParams.get("code")!;
    expect(new Date(json.gueltigBis).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    const [offen] = await sql`select * from openbuch_app_codes`;
    expect(offen!.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify([offen, await sql`select * from audit_log`])).not.toContain(code.split(".")[1]);
    expect((await oeffne(json.url)).status).toBe(303);
    expect((await oeffne(json.url)).status).toBe(401);

    const erster = (await rufe("sitzung", access)).json.url;
    const zweiter = (await rufe("sitzung", access)).json.url;
    expect((await oeffne(erster)).status).toBe(401);
    // Auch ein falscher Versuch verbraucht ihn: Raten hat genau einen
    expect((await oeffne(zweiter)).status).toBe(401);

    const abgelaufen = (await rufe("sitzung", access)).json.url;
    await sql`update openbuch_app_codes set ablauf_at = now() - interval '1 second' where geraet_id = ${id}`;
    expect((await oeffne(abgelaufen)).status).toBe(401);
    for (const krumm of ["", "x", `${id}.`, `${id}.${"A".repeat(43)}`, `${id}.${"A".repeat(5000)}`, "%00"])
      expect((await oeffne(`http://localhost:3000/api/app/oeffnen?code=${krumm}`)).status, krumm.slice(0, 50)).toBe(401);
  });

  it("zwei gleichzeitige Aufrufe desselben Codes ergeben eine Sitzung", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const { url } = (await rufe("sitzung", access)).json;
    const stati = (await Promise.all([oeffne(url), oeffne(url), oeffne(url)])).map(({ status }) => status);
    expect(stati.sort()).toEqual([303, 401, 401]);
    expect(await sitzungen()).toHaveLength(1);
  });

  it("nur eigene Seiten als Ziel, nie eine fremde Adresse oder Schnittstelle", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    for (const ziel of [
      "https://boese.example/",
      "//boese.example",
      "/\\boese.example",
      "/\tboese",
      "belege",
      "javascript:alert(1)",
      "/api/auth/sign-out",
      "/login",
      "/API/app/oeffnen?code=x",
      "/%61pi/app/oeffnen?code=x",
      "/f/andere/belege",
      7,
      { a: 1 },
    ])
      expect(await rufe("sitzung", access, { body: { ziel } }), String(ziel)).toMatchObject({ status: 400, json: { error: { code: "validation_failed" } } });
    expect((await rufe("sitzung", access, { body: "{kaputt" })).status).toBe(400);
    expect((await rufe("sitzung", access, { body: { ziel: `/${"a".repeat(9000)}` } })).status).toBe(400);
    // Was jemand an die Adresse hängt, zählt nicht: Das Ziel steht beim Code auf dem Server
    const { url } = (await rufe("sitzung", access)).json;
    expect((await oeffne(`${url}&ziel=https://boese.example/`)).ziel).toBe("/");
    expect((await webAnsicht(access, "/belege/../rechnungen#x")).ziel).toBe("/rechnungen");
  });

  it("öffnet nur in der App: kein fremder Browser, keine fremde Seite, keiner mit App-Sperre, und der Code bleibt dabei heil", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const { url } = (await rufe("sitzung", access)).json;
    const browser = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19.0 Safari/604.1";
    for (const [name, wert] of [
      ["user-agent", browser],
      ["user-agent", `${browser} MeinOpenBuchApp/1`],
      ["sec-fetch-site", "cross-site"],
      ["sec-fetch-site", "same-site"],
      // Auch nicht aus der offenen Web-Ansicht: Ein Link in die App mit dem Code eines anderen wechselte sonst dort das Konto
      ["sec-fetch-site", "same-origin"],
      ["cookie", "a=b; openbuch_sperre_0123456789ab=geheim"],
    ] as const) {
      const antwort = await oeffne(url, { [name]: wert });
      expect([antwort.status, antwort.cookie], `${name}: ${wert}`).toEqual([403, ""]);
    }
    expect((await oeffne(url, { "sec-fetch-site": "none" })).status).toBe(303);
  });

  it("übernimmt nie eine mitgebrachte Sitzung: immer ein neues Token, und die vorige Web-Ansicht des Geräts endet", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const untergeschoben = await imBrowser();
    const [vorher] = await sitzungen();
    const erste = await oeffne((await rufe("sitzung", access)).json.url, { cookie: untergeschoben });
    expect(erste.cookie).not.toBe(untergeschoben);
    const zweite = await webAnsicht(access);
    expect(zweite.cookie).not.toBe(erste.cookie);
    expect(await angemeldet(erste.cookie)).toBeNull();
    expect(await angemeldet(zweite.cookie)).toMatchObject({ id: "ina" });
    // Die Sitzung im Browser bleibt, wie sie war
    expect((await sitzungen()).filter(({ login_method }) => login_method !== "app")).toEqual([vorher]);
    expect(await angemeldet(untergeschoben)).toMatchObject({ id: "ina", inApp: false });
    // Ein selbst gebauter Cookie ohne gültige Unterschrift gilt nicht
    expect(await angemeldet(zweite.cookie.replace(/.{6}$/, "AAAAAA"))).toBeNull();
  });

  it("endet sofort: getrennt, gesperrt, ausgeschaltet und mit neuem Passwort", async () => {
    const wer = await person("mia", "mitarbeiter");
    const oeffneFuer = async () => {
      const verbindung = await verbinde(wer);
      const { cookie } = await webAnsicht(verbindung.access);
      expect(await angemeldet(cookie)).not.toBeNull();
      const offen = (await rufe("sitzung", verbindung.access)).json.url as string;
      return { ...verbindung, cookie, offen };
    };
    const tot = async ({ cookie, offen }: { cookie: string; offen: string }) => {
      expect(await angemeldet(cookie)).toBeNull();
      expect((await oeffne(offen)).status).toBe(401);
      expect((await m.rollen.requireUser(new Request("http://localhost:3000/api/beleg/1", { headers: { cookie } }), "inhaber")) as Response).toHaveProperty(
        "status",
        401,
      );
    };
    const abgemeldet = await oeffneFuer();
    expect((await rufe("trennen", abgemeldet.access)).status).toBe(204);
    await tot(abgemeldet);
    const getrennt = await oeffneFuer();
    await m.geraete.trenneGeraet("ina", getrennt.id);
    await tot(getrennt);
    // Auch wenn nur das Token widerrufen ist und die Zeile des Geräts noch steht
    const widerrufen = await oeffneFuer();
    await sql`update mcp_tokens set revoked_at = now() where id = ${widerrufen.id}`;
    await tot(widerrufen);
    const ausgeschaltet = await oeffneFuer();
    await m.geraete.erlaubeApp("ina", false);
    await tot(ausgeschaltet);
    expect((await sitzungen()).filter(({ login_method }) => login_method === "app")).toEqual([]);
    await m.geraete.erlaubeApp("ina", true);
    const gesperrt = await oeffneFuer();
    const { lockAccount } = await import("../zugang/index.ts");
    await lockAccount("ina", "mia");
    await tot(gesperrt);
  });

  it("ein neues Passwort und „Überall abmelden“ trennen die Geräte mit", async () => {
    const erstes = await verbinde(await person("ina", "inhaber"));
    const { cookie } = await webAnsicht(erstes.access);
    const browser = await imBrowser();
    const neu = { currentPassword: PASSWORT, newPassword: "winter-kiesel-boot-tasse", revokeOtherSessions: true };
    expect((await anfrageAuth("/change-password", browser, neu)).status).toBe(200);
    expect(await angemeldet(cookie)).toBeNull();
    expect((await rufe("verbindung", erstes.access)).status).toBe(401);
    expect((await erneuere(erstes.refresh)).status).toBe(400);
    const zweites = await verbinde(await person("ina", "inhaber"));
    const { meldeUeberallAb } = await import("../konto/index.ts");
    await meldeUeberallAb("ina");
    expect((await rufe("verbindung", zweites.access)).status).toBe(401);
  });

  it("umgeht die App-Sperre nicht: Sie bleibt im Browser, und in der App gibt es keine zum Ausschalten", async () => {
    const { schalteSperreEin } = await import("../../app-sperre.ts");
    const { access } = await verbinde(await person("ina", "inhaber"));
    const browser = await imBrowser();
    const [sitzung] = await sitzungen();
    const sperre = await schalteSperreEin("ina", sitzung!.id, null);
    await sql`update openbuch_app_sperren set aktiv_at = now() - interval '12 minutes'`;
    const gesperrt = `${browser}; ${sperre.name}=${sperre.wert}`;
    expect(await angemeldet(gesperrt)).toBeNull();
    const { url } = (await rufe("sitzung", access)).json;
    expect((await oeffne(url, { cookie: gesperrt })).status).toBe(403);
    // Auch die Web-Ansicht der App öffnet die gesperrte Sitzung des Browsers nicht wieder
    const { cookie } = await webAnsicht(access);
    expect(await angemeldet(cookie)).toMatchObject({ appSperre: false, inApp: true });
    expect(await angemeldet(gesperrt)).toBeNull();
    expect(await sql`select session_id from openbuch_app_sperren`).toEqual([{ session_id: sitzung!.id }]);
  });

  it("ist nie eine frische Anmeldung und ändert keine Zugangsdaten", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const { cookie } = await webAnsicht(access);
    for (const [pfad, body] of [
      ["/change-password", { currentPassword: PASSWORT, newPassword: "winter-kiesel-boot-tasse", revokeOtherSessions: true }],
      ["/passkey/generate-register-options", undefined],
      ["/passkey/delete-passkey", { id: "x" }],
      ["/two-factor/enable", { password: PASSWORT }],
      ["/list-sessions", undefined],
      ["/revoke-sessions", {}],
    ] as const)
      expect((await anfrageAuth(pfad, cookie, body)).status, pfad).toBe(403);
    // Diese beiden ließen die Handys stehen, deshalb gibt es sie auch im Browser nicht
    for (const pfad of ["/revoke-sessions", "/revoke-other-sessions"]) expect((await anfrageAuth(pfad, await imBrowser(), {})).status, pfad).toBe(403);
    expect((await anfrageAuth("/sign-out", cookie, {})).status).toBe(200);
    expect(await angemeldet(cookie)).toBeNull();
  });

  it("bringt den zweiten Faktor mit, wenn er beim Verbinden da war, und sonst nicht", async () => {
    await sql`insert into "user" (id, name, email, role) values ('stb', 'Sven', 'sven@example.test', 'steuerberatung')`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('stb', 'belege', 'bearbeiten')`;
    const schwach = await webAnsicht((await verbinde(await person("stb", "steuerberatung"))).access);
    expect(await angemeldet(schwach.cookie)).toMatchObject({ schwach: true, rechte: { belege: "lesen" } });
    const stark = await verbinde(await person("stb", "steuerberatung", { stark: true }));
    expect((await erneuere(stark.refresh)).body.scope).toContain("belege:anlegen");
    await sql`update "user" set two_factor_enabled = true where id = 'ina'`;
    const ohne = await webAnsicht((await verbinde(await person("ina", "inhaber"))).access);
    expect(await angemeldet(ohne.cookie)).toBeNull();
  });

  it("begrenzt, wie oft ein Gerät und eine Adresse es versuchen, und schreibt keinen Code ins Log", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const stati: number[] = [];
    for (let i = 0; i < 32; i++) stati.push((await rufe("sitzung", access)).status);
    expect([stati.filter((s) => s === 200).length, stati.at(-1)]).toEqual([30, 429]);
    const vonEiner = { "x-forwarded-for": "10.7.7.7" };
    const versuche: number[] = [];
    for (let i = 0; i < 31; i++) versuche.push((await oeffne("http://localhost:3000/api/app/oeffnen?code=x", vonEiner)).status);
    expect([versuche[29], versuche[30]]).toEqual([401, 429]);

    const zeilen: string[] = [];
    const { error, warn, info, log } = console;
    Object.assign(
      console,
      Object.fromEntries(["error", "warn", "info", "log"].map((art) => [art, (...teile: unknown[]) => void zeilen.push(teile.map(String).join(" "))])),
    );
    const zweites = await verbinde(await person("ina", "inhaber"), "Zweites");
    const { url } = (await rufe("sitzung", zweites.access)).json;
    await sql`alter table session rename column openbuch_geraet_id to weg`;
    const kaputt = await oeffne(url);
    await sql`alter table session rename column weg to openbuch_geraet_id`;
    Object.assign(console, { error, warn, info, log });
    expect(kaputt.status).toBe(500);
    expect(zeilen.length).toBeGreaterThan(0);
    for (const geheim of [new URL(url).searchParams.get("code")!.split(".")[1]!, zweites.access]) expect(zeilen.join("\n")).not.toContain(geheim);
    expect(KENNUNG).toContain("OpenBuchApp/");
  });
});
