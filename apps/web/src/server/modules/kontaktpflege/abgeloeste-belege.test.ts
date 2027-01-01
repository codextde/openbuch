import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { betrachter } from "../../rechte/betrachter.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Löst ein späterer Lauf aus Lexware Office eine ungeprüfte Fassung durch die gebuchte ab (#4516), zählt beim Kontakt nur diese. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Abgelöste Belege aus dem Archiv am Kontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let kontakt: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into company (id, name, bundesland, versteuerung, kontenrahmen, rechtsform) values (1, 'Testfirma', 'BY', 'soll', 'SKR03', 'gmbh')`;
    kontakt = (await sql<{ id: string }[]>`insert into contacts (name, is_customer, is_supplier) values ('Papier Nord GmbH', false, true) returning id`)[0]!.id;
    const [lauf] = await sql`insert into lexoffice_imports (source, status, progress) values ('lexoffice', 'fertig', '{}') returning id`;
    const fassung = async (status: string, gross: number, ersetzt: string | null) =>
      (
        await sql<{ id: string }[]>`insert into lexoffice_vouchers
          (lexoffice_id, source, import_id, replaces_id, type, direction, number, date, status, contact_id, net, tax, gross, taxes, categories, raw)
          values ('beleg-1', 'lexoffice', ${lauf!.id}, ${ersetzt}, 'purchaseinvoice', 'ausgabe', 'PN-7', '2025-11-20', ${status}, ${kontakt},
            ${gross}, 0, ${gross}, '[]', '[]', '{}') returning id`
      )[0]!.id;
    await fassung("open", 11_900, await fassung("unchecked", 5_000, null));
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });

  it("steht einmal in der Zeitleiste und zählt einmal im Hinweis des Kontoauszugs", async () => {
    const { ladeVerlauf } = await import("./index.ts");
    const { kontaktkonto } = await import("../auswertungen/index.ts");
    const inhaber = betrachter({ id: "test-user", role: "inhaber" });
    const { eintraege } = await ladeVerlauf(inhaber, kontakt, { gruppe: null, tags: [], nach: null }, "2026-12-01");
    expect(eintraege.flatMap((e) => (e.betrag ? [e.betrag.replaceAll("\u00a0", " ")] : []))).toEqual(["119,00 €"]);
    expect((await kontaktkonto(kontakt, "lieferant", { von: "2025-01-01", bis: "2025-12-31" }, "2026-12-01"))!.archiv).toBe(1);
  });
});
