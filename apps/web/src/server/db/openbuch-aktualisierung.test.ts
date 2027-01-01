import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import liste from "../../../drizzle-openbuch/liste.json";
import { testDatabaseUrl } from "../test-db.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";
import { bestandJeArt } from "./test-siegel-bestand.ts";

/*
 * Eine laufende Installation bekommt die eigenen Migrationen nach und nach, eine neue alle auf einmal. Beide müssen danach
 * dem Sollbestand entsprechen; sonst meldet „Kette prüfen“ auf jeder alten Installation eine geänderte Funktion.
 */
describe.skipIf(!testDatabaseUrl)("Eigene Migrationen nacheinander auf einer gefüllten Datenbank (Postgres)", () => {
  const ordner = (name: string) => fileURLToPath(new URL(`../../../${name}`, import.meta.url));
  let sql: postgres.Sql;

  beforeAll(async () => {
    const name = decodeURIComponent(new URL(testDatabaseUrl!).pathname.slice(1));
    const admin = postgres(process.env.TEST_DATABASE_URL!, { max: 1, onnotice: () => {} });
    await admin`drop database if exists ${admin(name)} with (force)`;
    await admin`create database ${admin(name)}`;
    await admin.end();
    sql = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
    await migrate(drizzle(sql), { migrationsFolder: ordner("drizzle") });
    await bestandJeArt(sql, "SKR03");
    for (const [i, name] of liste.entries()) {
      await openbuchMigrieren(sql, ordner("drizzle-openbuch"), liste.slice(0, i + 1));
      if (name === "konten_0003_toepfe") {
        await sql`with t as (insert into openbuch_toepfe (name, ziel) values ('Urlaub', 50000), ('Steuern', null) returning id)
          insert into openbuch_topf_regeln (topf_id, ab, art) select id, '2026-01-01', 'umsatzsteuer' from t`;
      }
      if (name === "grosse-datenmengen_0001_storno_zuordnung") {
        const vorlagen = { "bestaetigung:de": { subject: "Auftrag {nummer}", body: "Danke" }, "angebot:de": { subject: "Angebot", body: "" } };
        const benannte = [
          { id: "1", name: "Eilig", kind: "bestaetigung", language: "de", subject: "", body: "Eilig" },
          { id: "2", name: "Kurz", kind: "angebot", language: "de", subject: "", body: "Kurz" },
        ];
        await sql`insert into mail_settings (id, transport, from_address, reminder_to, templates, named_templates)
          values (1, 'instance', '', 'erika@example.de', ${JSON.stringify(vorlagen)}::jsonb, ${JSON.stringify(benannte)}::jsonb)
          on conflict (id) do update set templates = excluded.templates, named_templates = excluded.named_templates`;
        await sql`update letterhead_profiles set mail_templates = ${JSON.stringify({ "bestaetigung:en": { subject: "Order {nummer}", body: "" } })}::jsonb where is_default`;
        await sql`insert into openbuch_mail_files (kind, language, filename, mime_type, sha256, size, created_by)
          values ('bestaetigung', 'de', 'AGB.pdf', 'application/pdf', ${"a".repeat(64)}, 10, 'test')`;
      }
    }
  }, 300_000);
  afterAll(() => sql?.end());

  it("ein schon angelegter Topf behält sein Ziel", async () => {
    const regeln = await sql`select t.name, r.ziel::int from openbuch_topf_regeln r join openbuch_toepfe t on t.id = r.topf_id order by t.name`;
    expect(regeln.map((r) => [r.name, r.ziel])).toEqual([
      ["Steuern", null],
      ["Urlaub", 50_000],
    ]);
  });

  it("Folgeseiten bleiben, wie sie waren, bis jemand die neuen Angaben einschaltet", async () => {
    const { designWithDefaults } = await import("@haben/core");
    const [profil] = await sql`select settings from letterhead_profiles where is_default`;
    expect(designWithDefaults(profil!.settings).blatt).toMatchObject({ folgekopf: false, uebertrag: false, zusammenhalten: false, seitenzahl: "rechts" });
  });

  it("Vorlagen zur Auftragsbestätigung und ihre Anhänge heißen danach wie in Haben (#4386), andere bleiben", async () => {
    const [mail] = await sql`select templates, named_templates from mail_settings`;
    expect(mail!.templates).toEqual({
      "auftragsbestaetigung:de": { subject: "Auftrag {nummer}", body: "Danke" },
      "angebot:de": { subject: "Angebot", body: "" },
    });
    expect(mail!.named_templates.map((v: { name: string; kind: string }) => [v.name, v.kind])).toEqual([
      ["Eilig", "auftragsbestaetigung"],
      ["Kurz", "angebot"],
    ]);
    const [profil] = await sql`select mail_templates from letterhead_profiles where is_default`;
    expect(profil!.mail_templates).toEqual({ "auftragsbestaetigung:en": { subject: "Order {nummer}", body: "" } });
    expect(await sql`select kind from openbuch_mail_files`).toEqual([{ kind: "auftragsbestaetigung" }]);
  });

  it("„Kette prüfen“ meldet danach nichts", async () => {
    const { checkIntegrity } = await import("../modules/auswertungen/index.ts");
    const bericht = await checkIntegrity();
    expect(bericht.entries).toBeGreaterThan(0);
    expect(bericht).toMatchObject({ problems: [], truncated: false });
  });
});
