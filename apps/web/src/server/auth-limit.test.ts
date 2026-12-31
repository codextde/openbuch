import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cookieOf } from "./sso-test-provider.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "./test-db.ts";

const PASSWORT = "sommer-regen-dach-lampe";

describe.skipIf(!testDatabaseUrl)("Begrenzung der Anmeldung (Postgres)", () => {
  let sql: postgres.Sql;
  let handleAuth: typeof import("./auth.ts").handleAuth;

  const request = (path: string, body?: unknown, cookie = "") =>
    handleAuth(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { origin: "http://localhost:3000", "x-forwarded-for": "127.0.9.1", "content-type": "application/json", cookie },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  const anmelden = (password: string) => request("/sign-in/email", { email: "max@example.de", password });

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ handleAuth } = await import("./auth.ts"));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate user_logins, openbuch_anmeldungen, "user" cascade`;
    await sql`insert into "user" (id, name, email, role) values ('max', 'Max Kolberg', 'max@example.de', 'inhaber')`;
    await sql`insert into account (id, account_id, provider_id, user_id, password) values ('max-pw', 'max', 'credential', 'max', ${await hashPassword(PASSWORT)})`;
  });

  it("zählt nur Versuche, nicht das Lesen der eigenen Sitzung und Passkeys", async () => {
    const cookie = cookieOf((await anmelden(PASSWORT)).headers);
    for (const pfad of ["/get-session", "/passkey/list-user-passkeys"]) {
      const antworten = await Promise.all(Array.from({ length: 30 }, () => request(pfad, undefined, cookie)));
      expect(new Set(antworten.map(({ status }) => status)), pfad).toEqual(new Set([200]));
    }
    const versuche = [await anmelden("falsch-1"), await anmelden("falsch-2"), await anmelden("falsch-3")];
    expect(versuche.map(({ status }) => status)).toEqual([401, 401, 429]);
  });
});
