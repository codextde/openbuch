import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { angemeldet, appModule, erneuere, oeffne, person, rufe, stimmeZu, token, verbinde, webAnsicht } from "./test-app.ts";

/* Was alle Sitzungen einer Person beendet oder ihr Rechte nimmt, trennt auch ihre Handys. Alle Daten sind erfunden */

const server = join(import.meta.dirname, "../..");

/** Stellen, die nur eine einzelne Sitzung beenden, und wie viele; das Handy der Person geht das nichts an */
const NUR_EINE: Record<string, number> = {
  "app-sperre.ts": 1,
  "modules/konto/sitzungen.ts": 1,
  "sso-policy.ts": 1,
};

describe("Stellen, die Sitzungen beenden", () => {
  const zahl = (code: string, muster: RegExp) => code.match(muster)?.length ?? 0;
  const stellen = readdirSync(server, { recursive: true, encoding: "utf8" })
    .filter((datei) => datei.endsWith(".ts") && !datei.includes(".test.") && !datei.includes("/test-"))
    .map((datei) => ({ datei, code: readFileSync(join(server, datei), "utf8") }))
    .map(({ datei, code }) => ({
      datei,
      sitzungen: zahl(code, /\.delete\((?:schema\.)?session\)|delete from "?session\b/gi),
      geraete: zahl(code, /await vertrauenBeenden\(|await trenneFremdeGeraete\(|delete from openbuch_app_geraete\b/g),
    }))
    .filter(({ sitzungen }) => sitzungen > 0);

  it("findet sie", () => {
    expect(stellen.length).toBeGreaterThan(8);
  });

  it("jede trennt auch die Handys, es sei denn, sie meint nur eine Sitzung", () => {
    for (const { datei, sitzungen, geraete } of stellen) expect(geraete + (NUR_EINE[datei] ?? 0), datei).toBe(sitzungen);
  });
});

describe.skipIf(!testDatabaseUrl)("Handys enden mit den Sitzungen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let m: Awaited<ReturnType<typeof appModule>>;
  let withActor: typeof import("../../db/actor.ts").withActor;

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await appModule();
    ({ withActor } = await import("../../db/actor.ts"));
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    m.mcp.resetOAuthStateForTests();
    await leeren(sql)`truncate openbuch_app_einstellung, openbuch_app_geraete, mcp_tokens, mcp_oauth_clients, token_events, openbuch_rechte,
      openbuch_mitarbeiter_zugang, employees, "user", company cascade`;
    await sql`insert into company (id, name) values (1, 'Testfirma')`;
    await sql`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber'), ('mia', 'Mia', 'mia@example.test', 'mitarbeiter')`;
    await sql`insert into account (id, account_id, provider_id, user_id, password)
      values ('ina-pw', 'ina', 'credential', 'ina', ${await hashPassword("sommer-regen-dach-lampe")})`;
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('mia', 'belege', 'bearbeiten')`;
    await m.geraete.erlaubeApp("ina", true);
  });

  const mitAnsicht = async (id: string, role: "inhaber" | "mitarbeiter") => {
    const verbindung = await verbinde(await person(id, role), `Handy von ${id}`);
    const { cookie } = await webAnsicht(verbindung.access);
    expect(await angemeldet(cookie)).toMatchObject({ id });
    return { ...verbindung, cookie };
  };
  const tot = async ({ access, refresh, cookie }: Awaited<ReturnType<typeof mitAnsicht>>) => {
    expect(await angemeldet(cookie)).toBeNull();
    expect((await rufe("verbindung", access)).status).toBe(401);
    expect((await erneuere(refresh)).status).toBe(400);
  };
  const lebt = async ({ access, cookie }: Awaited<ReturnType<typeof mitAnsicht>>) => {
    expect((await rufe("verbindung", access)).status).toBe(200);
    expect(await angemeldet(cookie)).not.toBeNull();
  };

  it("„Nur mit Passkey anmelden“ trennt auch, was sich mit dem Passwort verbunden hat", async () => {
    const [ina, mia] = [await mitAnsicht("ina", "inhaber"), await mitAnsicht("mia", "mitarbeiter")];
    for (const id of ["p1", "p2"])
      await sql`insert into passkey (id, name, public_key, user_id, credential_id, counter, device_type, backed_up, created_at)
        values (${id}, ${id}, 'x', 'ina', ${id}, 0, 'x', false, now())`;
    const { setPasswordLogin } = await import("../../passwort-anmeldung.ts");
    await withActor("ina", (tx) => setPasswordLogin(tx, "ina", true, true));
    await tot(ina);
    await lebt(mia);
  });

  it.each(["ganz-neues-passwort-2027", undefined])("der Notausgang des Betreibers trennt wie bei den Sitzungen alle (neues Passwort: %s)", async (password) => {
    const [ina, mia] = [await mitAnsicht("ina", "inhaber"), await mitAnsicht("mia", "mitarbeiter")];
    const { prepareLocalOwner } = await import("../../db/local-owner.ts");
    expect(await prepareLocalOwner(sql, { userId: "ina", apply: true, password })).toMatchObject({ applied: true });
    await tot(ina);
    await tot(mia);
  });

  it("weniger Rechte, mehr Rechte und eine andere Rolle trennen das Handy der Person, kein anderes", async () => {
    const ina = await mitAnsicht("ina", "inhaber");
    for (const aendern of [
      () => sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('mia', 'bank', 'lesen')`,
      () => sql`update openbuch_rechte set stufe = 'lesen' where user_id = 'mia' and bereich = 'belege'`,
      () => sql`delete from openbuch_rechte where user_id = 'mia'`,
      () => sql`update "user" set role = 'vertrieb' where id = 'mia'`,
    ]) {
      const mia = await mitAnsicht("mia", "mitarbeiter");
      await aendern();
      await tot(mia);
    }
    await lebt(ina);
    const letztes = await sql`select action, responsible_id from token_events order by at desc, id desc limit 1`;
    expect(letztes).toEqual([{ action: "App getrennt: Handy von mia", responsible_id: "mia" }]);
  });

  it("nimmt jemand einer Person ihre Unterlagen, endet ihr Handy", async () => {
    const [angestellt] = await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (1, 'Mia', 'Muster', '1990-04-12', 'beschaeftigt', 400000, '2024-01-01') returning id`;
    const employeeId = angestellt!.id as string;
    await sql`insert into openbuch_mitarbeiter_zugang (id, employee_id) values ('mia', ${employeeId})`;
    const mia = await mitAnsicht("mia", "mitarbeiter");
    const { trenneMitarbeiter } = await import("../zugang/index.ts");
    await trenneMitarbeiter("ina", employeeId);
    await tot(mia);
  });

  it("keine Funktion in der Datenbank beendet Sitzungen, ohne die Handys zu trennen", async () => {
    const offen = await sql`select proname from pg_proc where prosrc ~* 'delete from "?session' and prosrc !~ 'haben_openbuch_app_trennen'`;
    expect(offen).toEqual([]);
  });

  it("endet die Anmeldung zwischen Zustimmung und Einlösen, entsteht kein Gerät", async () => {
    const zugestimmt = await stimmeZu(await person("ina", "inhaber"));
    const { meldeUeberallAb } = await import("../konto/index.ts");
    await meldeUeberallAb("ina");
    expect(await token(zugestimmt)).toMatchObject({ status: 400, body: { error: "invalid_grant" } });
    expect(await sql`select 1 from openbuch_app_geraete`).toHaveLength(0);
    expect(await m.geraete.geraeteDerPerson("ina")).toEqual([]);
  });

  it("auch nicht, wenn „Überall abmelden“ gerade läuft und das neue Gerät noch nicht sehen kann", async () => {
    const zugestimmt = await stimmeZu(await person("ina", "inhaber"));
    // let: Der Test hält die Abmeldung offen, bis das Gerät angelegt ist
    let fertig = () => {};
    const weiter = new Promise<void>((resolve) => (fertig = resolve));
    const abmelden = sql.begin(async (tx) => {
      await tx`delete from session where user_id = 'ina'`;
      await tx`delete from openbuch_app_geraete where user_id = 'ina'`;
      await weiter;
    });
    const einloesen = token(zugestimmt);
    await expect.poll(async () => (await sql`select 1 from openbuch_app_geraete`).length).toBe(1);
    fertig();
    await abmelden;
    expect((await einloesen).status).toBe(400);
    expect(await m.geraete.geraeteDerPerson("ina")).toEqual([]);
  });

  it.each(["Überall abmelden", "Sperren"])("„%s“ gelingt auch, während sich die Web-Ansicht öffnet", async (art) => {
    const ina = await mitAnsicht("ina", "inhaber");
    const { url } = (await rufe("sitzung", ina.access)).json;
    const wartet = async () => (await sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`).length;
    // let: das Öffnen beginnt erst, wenn die Sitzungen schon gesperrt sind
    let offen: ReturnType<typeof oeffne> | undefined;
    // Dieselbe Reihenfolge wie in lockAccount und meldeUeberallAb, mit einer Pause dazwischen
    await sql.begin(async (tx) => {
      if (art === "Sperren") await tx`select id from "user" where id = 'ina' for update`;
      await tx`delete from session where user_id = 'ina'`;
      offen = oeffne(url);
      await expect.poll(wartet).toBe(1);
      await tx`delete from openbuch_app_geraete where user_id = 'ina'`;
    });
    const { status, cookie } = await offen!;
    expect([303, 401]).toContain(status);
    if (cookie) expect(await angemeldet(cookie)).toBeNull();
    await tot(ina);
    expect(await sql`select 1 from session where login_method = 'app'`).toHaveLength(0);
  });

  it("trennt jemand das Handy, während sich die Web-Ansicht öffnet, sagt sie das wie bei einem abgelaufenen Link", async () => {
    const stati = new Set<number>();
    for (let i = 0; i < 20; i++) {
      const ina = await verbinde(await person("ina", "inhaber"), `Nr. ${i}`);
      const { url } = (await rufe("sitzung", ina.access)).json;
      const [offen] = await Promise.all([oeffne(url), m.geraete.trenneGeraet("ina", ina.id)]);
      stati.add(offen.status);
      if (offen.cookie) expect(await angemeldet(offen.cookie)).toBeNull();
    }
    expect([...stati].filter((status) => status !== 303 && status !== 401)).toEqual([]);
    expect(await sql`select 1 from session where login_method = 'app'`).toHaveLength(0);
  }, 120_000);
});
