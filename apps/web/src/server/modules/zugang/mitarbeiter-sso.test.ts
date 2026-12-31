import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* „Meine Unterlagen“ im SSO-Modus: Die Rolle steht dort nicht am Konto, sondern bei der letzten Anmeldung über den Anbieter */
describe.skipIf(!testDatabaseUrl)("Mitarbeiter verbinden im SSO-Modus (Postgres)", { timeout: 60_000 }, () => {
  const issuer = "https://idp.example.de";
  let sql: postgres.Sql;
  let zugang: typeof import("./index.ts");
  let max: string;

  beforeAll(async () => {
    for (const [name, wert] of Object.entries({
      ...{ OIDC_ONLY: "true", OIDC_ISSUER: issuer, OIDC_CLIENT_ID: "haben", OIDC_CLIENT_SECRET: "test" },
      ...{ OIDC_GROUP_INHABER: "owner", OIDC_GROUP_STEUERBERATUNG: "staff" },
    }))
      vi.stubEnv(name, wert);
    sql = await setupTestDb();
    zugang = await import("./index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
    await (await import("../../db/index.ts")).closeDatabase();
    vi.unstubAllEnvs();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate employees, "user" cascade`;
    [{ id: max }] = (await sql`insert into employees (personalnummer, vorname, nachname, geburtsdatum, art, monatsgehalt, eintritt)
      values (1, 'Max', 'Beispiel', '1980-04-12', 'beschaeftigt', 400000, '2024-01-01') returning id`) as unknown as [{ id: string }];
    for (const [id, rolle, bei] of [
      ["erika", "inhaber", issuer],
      ["tom", "mitarbeiter", issuer],
      ["petra", "mitarbeiter", issuer],
      ["kanzlei", "steuerberatung", issuer],
      ["entzogen", null, issuer],
      ["frueher", "inhaber", "https://alt.example.de"],
    ] as const) {
      await sql`insert into "user" (id, name, email, role) values (${id}, ${id}, ${`${id}@example.de`}, null)`;
      await sql`insert into sso_roles (user_id, issuer, role, confirmed_at) values (${id}, ${bei}, ${rolle}, now())`;
    }
    await sql`insert into openbuch_rechte (user_id, bereich, stufe) values ('petra', 'zugaenge', 'bearbeiten')`;
  });

  it("bietet die Konten des Anbieters an, verbindet sie, ändert das Ende und trennt sie wieder", async () => {
    expect((await zugang.mitarbeiterZugangStand(max)).frei.map((k) => k.id)).toEqual(["erika", "petra", "tom"]);
    await zugang.verbindeMitarbeiter("erika", { employeeId: max, userId: "tom", bis: null });
    expect((await zugang.mitarbeiterZugangStand(max)).konto).toMatchObject({ userId: "tom" });
    await zugang.setzeEnde("erika", { employeeId: max, bis: "2027-01-31" });
    await zugang.trenneMitarbeiter("erika", max);
    expect((await zugang.mitarbeiterZugangStand(max)).konto).toBeNull();
  });

  it("lässt nur jemanden verbinden, der jetzt Inhaber ist oder den Lohn sieht, und keine Steuerberatung", async () => {
    const mit = (actor: string, userId: string) => zugang.verbindeMitarbeiter(actor, { employeeId: max, userId, bis: null });
    await expect(mit("petra", "tom")).rejects.toThrow("nicht mehr dürfen als du");
    for (const actor of ["tom", "entzogen", "frueher"]) await expect(mit(actor, "tom")).rejects.toThrow("nur ein aktiver Inhaber");
    await expect(mit("erika", "kanzlei")).rejects.toThrow("Steuerberatung");
    await expect(mit("erika", "entzogen")).rejects.toThrow();
  });
});
