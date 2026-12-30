import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cookieOf } from "./sso-test-provider.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "./test-db.ts";

/* App-Sperre gegen die echte Anmeldung: Ab elf Minuten ohne Bedienung gilt die Sitzung nirgends mehr, bis zur neuen Anmeldung */

const PASSWORT = "sommer-regen-dach-lampe";

describe.skipIf(!testDatabaseUrl)("App-Sperre (Postgres)", () => {
  let sql: postgres.Sql;
  let handleAuth: typeof import("./auth.ts").handleAuth;
  let rollen: typeof import("./rollen.ts");
  let sperre: typeof import("./app-sperre.ts");
  let client = 1;

  const request = (path: string, body?: unknown, cookie = "") =>
    handleAuth(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": `127.0.4.${client++ % 250}`, "content-type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const anmelden = async (cookie = "") => cookieOf((await request("/sign-in/email", { email: "max@example.de", password: PASSWORT }, cookie)).headers);
  const wer = (cookie: string) => rollen.sessionUser(new Headers({ cookie }));
  const sitzungen = async () => (await sql`select id from session order by created_at`).map(({ id }) => id as string);
  const pause = (minuten: number) => sql`update openbuch_app_sperren set aktiv_at = now() - ${`${minuten} minutes`}::interval`;

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ handleAuth } = await import("./auth.ts"));
    rollen = await import("./rollen.ts");
    sperre = await import("./app-sperre.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate openbuch_app_sperren, user_logins, openbuch_anmeldungen, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max Kolberg', 'max@example.de', 'inhaber')`;
    await sql`insert into account (id, account_id, provider_id, user_id, password) values ('max-pw', 'max', 'credential', 'max', ${await hashPassword(PASSWORT)})`;
  });

  it("sperrt Seiten, Dateien und Kontoverwaltung nach der Pause, und Bedienung danach öffnet nicht wieder", async () => {
    const cookie = await anmelden();
    expect(await wer(cookie)).toMatchObject({ id: "max", appSperre: false });
    const [sitzung = ""] = await sitzungen();
    await sperre.schalteSperreEin("max", sitzung, "Mozilla/5.0 (iPhone) Version/19.0 Safari/604.1");
    await pause(10);
    expect(await wer(cookie)).toMatchObject({ appSperre: true });
    await sperre.meldeBedienung(sitzung);
    await pause(12);
    expect(await wer(cookie)).toBeNull();
    expect(await rollen.requireUser(new Request("http://localhost:3000/api/beleg/1", { headers: { cookie } }), "inhaber")).toHaveProperty("status", 401);
    expect(await rollen.sitzungGesperrt(new Headers({ cookie }))).toBe(true);
    await sperre.meldeBedienung(sitzung);
    expect(await wer(cookie)).toBeNull();
    for (const [pfad, body] of [
      ["/passkey/list-user-passkeys", undefined],
      ["/list-sessions", undefined],
      ["/passkey/delete-passkey", { id: "x" }],
      ["/change-password", { currentPassword: PASSWORT, newPassword: "winter-kiesel-boot-tasse", revokeOtherSessions: true }],
      ["/password-login", { nurPasskey: false }],
    ] as const)
      expect((await request(pfad, body, cookie)).status, pfad).toBe(401);
    expect((await request("/passkey/generate-authenticate-options", undefined, cookie)).status).toBe(200);
    expect((await request("/sign-out", {}, cookie)).status).toBe(200);
  });

  it("gilt nach der neuen Anmeldung im selben Browser weiter und beendet die alte Sitzung", async () => {
    const alt = await anmelden();
    const [erste = ""] = await sitzungen();
    const { name, wert } = await sperre.schalteSperreEin("max", erste, null);
    await pause(30);
    const neu = await anmelden(`${alt}; ${name}=${wert}`);
    expect(await sitzungen()).toHaveLength(1);
    expect(await wer(neu)).toMatchObject({ appSperre: true });
    expect(await wer(alt)).toBeNull();
    await pause(12);
    expect(await wer(neu)).toBeNull();

    // Ein anderer Browser derselben Person bleibt unberührt
    const anderer = await anmelden();
    expect(await wer(anderer)).toMatchObject({ appSperre: false });
    expect(await sitzungen()).toHaveLength(2);
  });

  it("lässt sich ausschalten und steht im Änderungsprotokoll, die Bedienung nicht", async () => {
    const cookie = await anmelden();
    const [sitzung = ""] = await sitzungen();
    const [{ seq: vorher } = { seq: 0 }] = await sql`select coalesce(max(seq), 0) as seq from audit_log`;
    await sperre.schalteSperreEin("max", sitzung, null);
    await sperre.meldeBedienung(sitzung);
    await sperre.schalteSperreAus("max", sitzung);
    expect(await wer(cookie)).toMatchObject({ appSperre: false });
    const zeilen = await sql`select action, actor from audit_log where table_name = 'openbuch_app_sperren' and seq > ${vorher} order by seq`;
    expect(zeilen.map(({ action, actor }) => [action, actor])).toEqual([
      ["INSERT", "max"],
      ["DELETE", "max"],
    ]);
  });
});
