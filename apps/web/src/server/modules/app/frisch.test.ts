import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitNamen, mitRumpf, type ServerFn, serverFnAufrufen } from "../../test-server-fn.ts";
import { angemeldet, appModule, person, verbinde, webAnsicht } from "./test-app.ts";

/*
 * Verbinden geht nur mit einer Anmeldung, die keine fünf Minuten alt ist. Die Web-Ansicht darf davon nichts erben: Was sie damit
 * anlegen könnte, eine Einladung als Inhaber oder ein API-Token, überlebte das Trennen. Hier rufen die echten Server Functions an.
 */
vi.mock("@tanstack/react-start", async (original) => {
  const echt = await original<typeof import("@tanstack/react-start")>();
  return { ...echt, createServerFn: mitRumpf(echt.createServerFn) };
});

describe.skipIf(!testDatabaseUrl)("Die Web-Ansicht der OpenBuch-App ist nie eine frische Anmeldung (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;
  let fns: Record<string, ServerFn>;
  let startOptions: unknown;

  const rufFn = (name: string, cookie: string, data: unknown): Promise<string> =>
    serverFnAufrufen(fns[name]!, { method: "POST", headers: { cookie }, data, startOptions }).then(
      ({ error }) => error?.message ?? "ging",
      (error: unknown) => String(error),
    );

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
    fns = {
      ...mitNamen("zugang", await import("../../functions/zugang.ts")),
      ...mitNamen("mcp", await import("../../functions/mcp.ts")),
      ...mitNamen("zahlungsauftraege", await import("../../functions/zahlungsauftraege.ts")),
    } as Record<string, ServerFn>;
    startOptions = await (await import("../../../start.ts")).startInstance.getOptions();
    await import("@tanstack/react-start/server");
    await sql`insert into company (id, name) values (1, 'Testfirma') on conflict do nothing`;
    await sql`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber')`;
    await m.geraete.erlaubeApp("ina", true);
    await m.mcp.setMcpEnabled("ina", true);
  }, 300_000);
  afterAll(async () => {
    await sql?.end();
  });

  it("gleich nach dem Verbinden geht weder Einladen noch ein API-Token noch Senden an die Bank", async () => {
    const { access } = await verbinde(await person("ina", "inhaber"));
    const { cookie } = await webAnsicht(access);
    expect(await angemeldet(cookie)).toMatchObject({ id: "ina", konto: "inhaber", inApp: true });
    const nicht = /nur in den ersten (fünf|15) Minuten nach der Anmeldung/;
    expect(await rufFn("createInvitationFn", cookie, { label: "Gast", role: "inhaber" })).toMatch(nicht);
    expect(await rufFn("createMcpTokenFn", cookie, { name: "bleibt", scopes: ["rechnungen:lesen"], days: 365 })).toMatch(nicht);
    expect(await rufFn("sendeAuftragFn", cookie, { id: crypto.randomUUID() })).toMatch(nicht);
    expect(await sql`select 1 from invitations`).toHaveLength(0);
    expect(await sql`select 1 from mcp_tokens where name = 'bleibt'`).toHaveLength(0);
  });

  it("in Better Auth zählt sie genauso als alt", async () => {
    const [sitzung] = await sql`select extract(epoch from created_at)::int as seit_1970 from session where login_method = 'app'`;
    expect(sitzung!.seit_1970).toBe(0);
  });
});
