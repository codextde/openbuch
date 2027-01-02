import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { openbuchMigrieren } from "./openbuch-migrationen.ts";

const eigene = fileURLToPath(new URL("../../../drizzle-openbuch", import.meta.url));
const haben = fileURLToPath(new URL("../../../drizzle", import.meta.url));

describe("Geänderte Funktionen aus Haben", () => {
  const definiert = (sql: string) => [...sql.matchAll(/create (?:or replace )?function "?(?:public"?\.)?"?(haben_\w+)/gi)].map((t) => t[1]!);
  const dateien = readdirSync(eigene, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".sql"));
  const lies = (name: string) => readFileSync(`${eigene}/${name}`, "utf8");
  const migrationen = readdirSync(haben)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  // Ändert Haben eine dieser Funktionen, gehört die Änderung in unsere Fassung und die Kopfzeile auf die neue Datei
  it("bauen auf der letzten Fassung aus Haben auf", () => {
    for (const name of dateien.filter((datei) => datei.startsWith("funktionen"))) {
      const sql = lies(name);
      const grundlage = /^-- Grundlage: (\S+\.sql)$/m.exec(sql)?.[1];
      for (const funktion of definiert(sql))
        expect({ name, grundlage }).toEqual({
          name,
          grundlage: migrationen.filter((datei) => definiert(readFileSync(`${haben}/${datei}`, "utf8")).includes(funktion)).at(-1),
        });
    }
  });

  it("stehen in funktionen/, nicht in einer Migration", () => {
    const vonHaben = new Set(migrationen.flatMap((datei) => definiert(readFileSync(`${haben}/${datei}`, "utf8"))));
    vonHaben.delete("haben_audited_append_only_tables");
    for (const name of dateien.filter((datei) => !datei.startsWith("funktionen")))
      expect({ name, funktionen: definiert(lies(name)).filter((funktion) => vonHaben.has(funktion)) }).toEqual({ name, funktionen: [] });
  });
});

describe("Ersetzte Sperren und Prüfungen aus Haben", () => {
  // Name der Sperre: die letzte Migration aus Haben, die sie nennt, und unsere, die sie ersetzen oder entfernen; die letzte gilt
  const ERSETZT: Record<string, [haben: string, ...openbuch: string[]]> = {
    user_role: ["0602_rolle_vertrieb.sql", "rechte_0001_rechte.sql"],
    invitations_role: ["0611_mehrere_inhaber.sql", "rechte_0001_rechte.sql"],
    sso_roles_role: ["0602_rolle_vertrieb.sql", "rechte_0001_rechte.sql"],
    user_role_fixed: ["0149_zugaenge_trigger.sql", "rechte_0001_rechte.sql"],
    abruf_laeufe_anbieter: [
      "0514_abruf_laeufe.sql",
      "konten_0005_abrufe.sql",
      "firmen_0002_shops.sql",
      "anbindungen_0001_shops.sql",
      "reste-bank_0003_klarna.sql",
      "karten-anbieter_0001_pleo.sql",
      "karten-anbieter_0002_pliant.sql",
    ],
    haben_bank_duplicate_import_blocked: ["0590_easybank_dubletten.sql", "karten-anbieter_0004_camt052_dubletten.sql"],
    zm_filings_month: ["0646_zm_jaehrlich.sql", "berichte_0002_zm_monatlich.sql"],
    employees_stufe_c: ["0507_lohn_stufe_c_bestand.sql", "lohn-kern_0001_stammdaten.sql"],
    payslips_stufe_c: ["0507_lohn_stufe_c_bestand.sql", "lohn-kern_0001_stammdaten.sql"],
    payslip_cancellations_stufe_c: ["0507_lohn_stufe_c_bestand.sql", "lohn-kern_0001_stammdaten.sql"],
    text_blocks_kind: ["0085_textbausteine.sql", "editor_0002_positionen.sql"],
    text_blocks_standard_fuer: ["0317_standard_je_mahnstufe.sql", "editor_0003_belegangaben.sql"],
    text_blocks_standard_passt: ["0715_lieferschein_einleitung.sql", "editor_0003_belegangaben.sql"],
    company_rechtsform: ["0439_ek.sql", "gesellschaften_0001_rechtsformen.sql", "reste-verkauf_0003_rechtsformen.sql"],
    company_bilanz_ab_jahr: ["0481_bilanzbeginn_einzelunternehmen.sql", "gesellschaften_0001_rechtsformen.sql", "reste-verkauf_0003_rechtsformen.sql"],
  };
  const sqlAus = (ordner: string) =>
    readdirSync(ordner)
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => ({ name, sql: readFileSync(`${ordner}/${name}`, "utf8") }));
  const inHaben = sqlAus(haben);

  it("eine neue Migration aus Haben, die eine davon anfasst, wird von Hand zusammengeführt", () => {
    for (const [name, [zuletzt, ...unsere]] of Object.entries(ERSETZT)) {
      const letzte = inHaben.filter(({ sql }) => new RegExp(`\\b${name}\\b`).test(sql)).at(-1)?.name;
      expect(
        letzte,
        `${letzte} ändert „${name}“ aus Haben, das ${unsere.at(-1)} ersetzt hat. Auf einer laufenden Installation kommt sie danach, auf einer neuen davor. ` +
          `Beim Zusammenführen: 1. In ${letzte} unsere Fassung aufnehmen, bei den Rollen also 'mitarbeiter' in jede neue Liste: Sonst scheitert sie an ` +
          "vorhandenen Mitarbeitern oder nimmt ihnen die Rolle. 2. Eine eigene Migration in drizzle-openbuch/ anlegen, die denselben Namen mit beiden Änderungen neu setzt. " +
          "3. Die neue Datei hier in ERSETZT eintragen. Siehe docs/entwicklung-migrationen.md.",
      ).toBe(zuletzt);
    }
  });

  it("jede eigene Migration, die etwas aus Haben entfernt, steht in der Liste", () => {
    for (const { name, sql } of sqlAus(eigene))
      for (const [, objekt] of sql.matchAll(/DROP (?:CONSTRAINT|TRIGGER) (?:IF EXISTS )?"?(\w+)/gi))
        if (inHaben.some((datei) => new RegExp(`\\b${objekt}\\b`).test(datei.sql))) expect(ERSETZT[objekt!]?.slice(1), objekt).toContain(name);
  });
});

describe.skipIf(!testDatabaseUrl)("Prüfliste nach einer Migration aus Haben (Postgres)", () => {
  let sql: postgres.Sql;
  beforeAll(async () => {
    sql = await setupTestDb();
  });
  afterAll(() => sql?.end());

  it("nimmt die eigenen, nur anhängbaren Tabellen wieder auf", async () => {
    await sql.unsafe(`create table openbuch_probe_nachweis (id uuid primary key);
      create trigger openbuch_probe_nachweis_fest before update or delete on openbuch_probe_nachweis for each row execute function haben_append_only();
      create table openbuch_probe_offen (id uuid primary key);`);
    const liste = async () => (await sql<{ t: string[] }[]>`select haben_audited_append_only_tables() as t`)[0]!.t;
    const vorher = (await liste()).filter((name) => !name.startsWith("openbuch_probe"));
    // So ersetzt eine Migration aus Haben die Liste: ganz und ohne unsere Tabellen
    const nurHaben = vorher.filter((name) => !name.startsWith("openbuch_"));
    await sql.unsafe(
      `create or replace function haben_audited_append_only_tables() returns text[] language sql immutable as $$ select array[${nurHaben.map((name) => `'${name}'`).join(",")}]::text[] $$`,
    );
    await openbuchMigrieren(sql, eigene);
    expect((await liste()).sort()).toEqual([...vorher, "openbuch_probe_nachweis"].sort());
    await openbuchMigrieren(sql, eigene);
    expect(await liste()).toHaveLength(vorher.length + 1);
  });
});
