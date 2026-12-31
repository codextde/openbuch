import { hashPassword } from "better-auth/crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "./firmen/test-firmen.ts";
import { cookieOf } from "./sso-test-provider.ts";
import { setupTestDb, testDatabaseUrl } from "./test-db.ts";

/* App-Sperre mit mehreren Firmen: Sie steht neben den Sitzungen in der Zentrale und sperrt den Browser für alle. Alle Daten sind erfunden */

const PASSWORT = "sommer-regen-dach-lampe";

describe.skipIf(!testDatabaseUrl)("App-Sperre mit mehreren Firmen (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("./firmen/kontext.ts");
  let rollen: typeof import("./rollen.ts");
  let cookie: string;

  const anmelden = async (davor = "") => {
    const { handleAuth } = await import("./auth.ts");
    const headers = { origin: "http://localhost:3000", "x-forwarded-for": "127.0.5.1", "content-type": "application/json", cookie: davor };
    const body = JSON.stringify({ email: "ina@example.de", password: PASSWORT });
    return cookieOf((await handleAuth(new Request("http://localhost:3000/api/auth/sign-in/email", { method: "POST", headers, body }))).headers);
  };
  const wer = (firma: typeof HAUPT, wert = cookie) => kontext.inFirma(firma, () => rollen.sessionUser(new Headers({ cookie: wert })));
  const person = (wert = cookie) => kontext.inZentrale(() => rollen.angemeldetePerson(new Headers({ cookie: wert })));

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    kontext = await import("./firmen/kontext.ts");
    rollen = await import("./rollen.ts");
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.de', 'inhaber')`;
    await haupt`insert into account (id, account_id, provider_id, user_id, password) values ('ina-pw', 'ina', 'credential', 'ina', ${await hashPassword(PASSWORT)})`;
    cookie = await anmelden();
    // Eingeschaltet, als es nur eine Firma gab
    const [sitzung] = await haupt`select id from session`;
    const { schalteSperreEin } = await import("./app-sperre.ts");
    const { name, wert } = await schalteSperreEin("ina", sitzung!.id, null);
    cookie += `; ${name}=${wert}`;
    test = await zweiteFirma(haupt);
    const { personEintragen } = await import("./firmen/zugang.ts");
    await kontext.inFirma(ZWEITE, () => personEintragen("ina", { id: "ina", name: "Ina", email: "ina@example.de" }, "mitarbeiter"));
  }, 120_000);
  afterAll(async () => {
    await test?.schliessen();
    await haupt?.end();
  });

  it("zieht mit der zweiten Firma um, gilt in beiden, und eine gesperrte Sitzung öffnet auch „Alle Firmen“ nicht", async () => {
    expect(await haupt`select 1 from openbuch_app_sperren`).toHaveLength(0);
    expect([(await wer(HAUPT))?.appSperre, (await wer(ZWEITE))?.appSperre, (await person())?.id]).toEqual([true, true, "ina"]);
    await test.zentrale`update openbuch_app_sperren set aktiv_at = now() - interval '12 minutes'`;
    expect([await wer(HAUPT), await wer(ZWEITE), await person()]).toEqual([null, null, null]);
    expect(await kontext.inFirma(ZWEITE, () => rollen.sitzungGesperrt(new Headers({ cookie })))).toBe(true);
  });

  it("nach der neuen Anmeldung laufen die Mitteilungen auf dem Gerät in jeder Firma weiter", async () => {
    const [alt] = await test.zentrale`select id from session`;
    for (const sql of [haupt, test.zweite])
      await sql`insert into openbuch_push_abos (user_id, zentrale_sitzung, adresse_hash, geraet, ciphertext) values ('ina', ${alt!.id}, 'x', 'Handy', '\\x00')`;
    const neu = await anmelden(cookie);
    expect((await wer(ZWEITE, `${neu}; ${cookie.split("; ").at(-1)}`))?.appSperre).toBe(true);
    const [sitzung, ...weitere] = await test.zentrale`select id from session`;
    expect(weitere).toEqual([]);
    for (const sql of [haupt, test.zweite]) expect(await sql`select zentrale_sitzung as s from openbuch_push_abos`).toEqual([{ s: sitzung!.id }]);
  });
});
