import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Zeitraum der Auswertungen ohne Angabe (Postgres)", () => {
  let sql: postgres.Sql;
  let berichtsTag: typeof import("./berichtstag.ts").berichtsTag;
  const kalender = { wirtschaftsjahrBeginn: 1 };
  const buche = (date: string) =>
    sql.begin(async (tx) => {
      const [buchung] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${date}, 'Test', 'manual', gen_random_uuid(), 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${buchung!.id}, '1200', 100, 0), (${buchung!.id}, '1800', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${buchung!.id}`;
    });

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ berichtsTag } = await import("./berichtstag.ts"));
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, seals, audit_log, audit_chain cascade`;
  });

  it("ist heute, ohne Buchung und mit einer im laufenden Jahr", async () => {
    expect(await berichtsTag(kalender, "2027-01-01")).toBe("2027-01-01");
    await buche("2026-12-20");
    await buche("2027-01-01");
    expect(await berichtsTag(kalender, "2027-01-01")).toBe("2027-01-01");
  });

  it("ist der letzte Buchungstag des alten Jahres, solange das neue leer ist", async () => {
    await buche("2026-12-20");
    // Eine vorausdatierte Buchung füllt das neue Jahr noch nicht
    await buche("2027-01-15");
    expect(await berichtsTag(kalender, "2027-01-01")).toBe("2026-12-20");
    // Im abweichenden Wirtschaftsjahr ab Juli liegt der 20. Dezember im selben Jahr
    expect(await berichtsTag({ wirtschaftsjahrBeginn: 7 }, "2027-01-01")).toBe("2027-01-01");
  });

  it("springt nicht über ein ganzes Jahr zurück", async () => {
    await buche("2024-05-02");
    expect(await berichtsTag(kalender, "2027-01-01")).toBe("2027-01-01");
  });
});
