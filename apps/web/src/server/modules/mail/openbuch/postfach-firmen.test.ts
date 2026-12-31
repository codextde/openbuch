import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type FirmenTest, HAUPT, ZWEITE, zweiteFirma } from "../../../firmen/test-firmen.ts";
import { setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

/* Postfach und Sicherheitshinweise mit mehreren Firmen. Alle Daten sind erfunden */

const VERBUNDEN = new Date("2026-12-01T09:00:00Z");

describe.skipIf(!testDatabaseUrl)("Postfach je Firma (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let haupt: postgres.Sql;
  let test: FirmenTest;
  let kontext: typeof import("../../../firmen/kontext.ts");
  let konto: typeof import("./postfach-konto.ts");

  const in1 = <T>(work: () => T): T => kontext.inFirma(HAUPT, work);
  const in2 = <T>(work: () => T): T => kontext.inFirma(ZWEITE, work);

  beforeAll(async () => {
    haupt = await setupTestDb({ freshDb: true });
    await haupt`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.com', 'inhaber')`;
    test = await zweiteFirma(haupt);
    kontext = await import("../../../firmen/kontext.ts");
    konto = await import("./postfach-konto.ts");
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await test?.schliessen();
    await haupt?.end();
  });

  it("sendet jede Firma mit ihrem eigenen Zugriffstoken, auch wenn beide zur selben Zeit verbunden wurden", async () => {
    // Der nachgebaute Anbieter nennt im Zugriffstoken, wessen Refresh-Token er bekam. Mit einer IP-Adresse braucht der Test kein DNS
    (await import("../../../env.ts")).env().MAILPOSTFACH_URL = "http://127.0.0.1:9";
    vi.stubGlobal("fetch", async (_adresse: string, { body }: { body: URLSearchParams }) =>
      Response.json({ access_token: `zugang-${body.get("refresh_token")}`, expires_in: 3599 }),
    );
    for (const [sql, name] of [
      [haupt, "erste"],
      [test.zweite, "zweite"],
    ] as const) {
      const ciphertext = konto.versiegeln({ clientSecret: "x", refreshToken: name });
      const adresse = `${name}@firma.example`;
      await sql`insert into openbuch_mail_accounts (id, client_id, ciphertext, address, account_id, from_address, connected_at)
        values ('google', 'client', ${ciphertext}, ${adresse}, ${name}, ${adresse}, ${VERBUNDEN.toISOString()})`;
    }
    const token = () => konto.zugriffstoken("google", VERBUNDEN);
    expect([await in1(token), await in2(token), await in1(token), await in2(token)]).toEqual([
      "zugang-erste",
      "zugang-zweite",
      "zugang-erste",
      "zugang-zweite",
    ]);
  });

  it("nennt dem Anbieter je Firma die eigene Weiterleitung; die der ersten bleibt die von früher", async () => {
    const { postfachRueckadresse } = await import("./postfach-anmeldung.ts");
    expect([in1(postfachRueckadresse), in2(postfachRueckadresse)].map((adresse) => new URL(adresse).pathname)).toEqual([
      "/api/mail/callback",
      "/f/zweite/api/mail/callback",
    ]);
  });

  it("zeigt nicht zugestellte Hinweise zum Zugang in jeder Firma, die zur Firma nur dort", async () => {
    const { offeneHinweise } = await import("../../konto/index.ts");
    const { personEintragen } = await import("../../../firmen/zugang.ts");
    await in2(() => personEintragen("ina", { id: "ina", name: "Ina", email: "ina@example.com" }, "inhaber"));
    const vormerken = (sql: postgres.Sql, betreff: string) =>
      sql`insert into openbuch_sicherheitsmails (an, betreff, text, erstellt_at)
        values ('ina@example.com', ${`OpenBuch: ${betreff}`}, ${`Hallo,\n\n${betreff}.`}, now() - interval '1 hour')`;
    await vormerken(test.zentrale, "Passwort geändert");
    await vormerken(test.zweite, "Bankverbindung geändert");
    const betreffe = async () => (await offeneHinweise("ina")).map(({ betreff }) => betreff);
    expect(await in1(betreffe)).toEqual(["Passwort geändert"]);
    expect(await in2(betreffe)).toEqual(["Bankverbindung geändert", "Passwort geändert"]);
  });
});
