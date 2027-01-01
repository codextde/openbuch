import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rechnungUndBeleg } from "../auswertungen/test-rechnung-und-beleg.ts";
import type { AppZeitraum } from "./kennzahlen.ts";

/* Kennzahlen der App gegen die Übersicht: Rechnung über 1.190 €, am 20.05. bezahlt, Beleg über 238 €, am 10.06. bezahlt (test-rechnung-und-beleg.ts) */

describe.skipIf(!testDatabaseUrl)("Kennzahlen der OpenBuch-App (Postgres)", () => {
  // let: entsteht erst mit der Datenbank des Workers
  let sql: postgres.Sql;
  let zahlen: typeof import("./kennzahlen.ts");
  let uebersicht: typeof import("../auswertungen/index.ts");
  const ina = { id: "ina", role: "inhaber", konto: "inhaber", rechte: {} } as const;
  const hole = (zeitraum: AppZeitraum, heute = "2026-07-15") => zahlen.kennzahlen(ina, zeitraum, heute);
  const kurz = async (zeitraum: AppZeitraum, heute?: string) => {
    const { von, bis, einnahmen, ausgaben, ergebnis } = await hole(zeitraum, heute);
    return [von, bis, einnahmen, ausgaben, ergebnis];
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    zahlen = await import("./kennzahlen.ts");
    uebersicht = await import("../auswertungen/index.ts");
  }, 120_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, bank_transactions, bank_imports, bank_accounts, journal_lines, journal_entries,
      document_amounts, documents, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into "user" (id, name, email, role) values ('ina', 'Ina', 'ina@example.test', 'inhaber') on conflict (id) do update set overview_cards = null`;
  });

  it("zählt Monat, Vormonat, Quartal und Jahr aus denselben Zahlen wie die Karte der Übersicht", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    expect(await kurz("monat")).toEqual(["2026-07-01", "2026-07-31", 0, 0, 0]);
    expect(await kurz("vormonat")).toEqual(["2026-06-01", "2026-06-30", 0, 23_800, -23_800]);
    expect(await kurz("quartal", "2026-06-15")).toEqual(["2026-04-01", "2026-06-30", 119_000, 23_800, 95_200]);
    expect(await kurz("jahr")).toEqual(["2026-01-01", "2026-12-31", 119_000, 23_800, 95_200]);
    expect(await kurz("vorjahr")).toEqual(["2025-01-01", "2025-12-31", 0, 0, 0]);
    expect(await kurz("vorjahr", "2027-01-10")).toEqual(["2026-01-01", "2026-12-31", 119_000, 23_800, 95_200]);
    expect(await kurz("vormonat", "2027-01-10")).toEqual(["2026-12-01", "2026-12-31", 0, 0, 0]);
    const karte = await uebersicht.geschaeftsentwicklung("bwa", 0, "2026-07-15");
    expect((await hole("jahr")).einnahmen).toBe(karte.einnahmen.reduce((s, wert) => s + wert, 0));
  });

  it("nimmt die Berechnung, die sich die Person in der Karte gewählt hat", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
    const { saveEntwicklungAnsicht } = await import("../zugang/index.ts");
    await saveEntwicklungAnsicht("ina", "beleg-netto");
    expect((await hole("jahr")).einnahmen).toBe(100_000);
  });

  it("folgt dem Wirtschaftsjahr, auch wenn ein Quartal über seine Grenze reicht, und zählt vor der Gründung nichts", async () => {
    await rechnungUndBeleg(sql, "gmbh", "SKR04", "soll");
    await ohneTrigger(sql, (tx) => tx`update company set wirtschaftsjahr_beginn = 6`);
    // 2026/27 ab Juni: Der Mai liegt im Jahr davor, der Juni im laufenden
    const quartal = await hole("quartal", "2026-06-15");
    const einzeln = await Promise.all([hole("vormonat", "2026-05-10"), hole("monat", "2026-05-10"), hole("monat", "2026-06-15")]);
    expect(quartal.einnahmen).toBe(einzeln.reduce((s, { einnahmen }) => s + einnahmen, 0));
    expect(await kurz("jahr", "2026-06-15").then((werte) => werte.slice(0, 2))).toEqual(["2026-06-01", "2027-05-31"]);
    await ohneTrigger(sql, (tx) => tx`update company set wirtschaftsjahr_beginn = 1, founded_on = '2026-02-10'`);
    expect(await kurz("vorjahr")).toEqual(["2025-01-01", "2025-12-31", 0, 0, 0]);
    expect((await hole("jahr")).von).toBe("2026-02-10");
    expect(await kurz("monat", "2026-01-15")).toEqual(["2026-01-01", "2026-01-31", 0, 0, 0]);
  });

  it("nennt Offenes und Überfälliges wie die Übersicht, Belege nur mit dem Recht darauf", async () => {
    await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "soll");
    await sql`insert into documents (filename, mime_type, size, sha256) values ('a.pdf', 'application/pdf', 1, 'x1')`;
    const { invoiceSummary } = await import("../rechnungen/index.ts");
    const { openPositions, offeneArbeit } = uebersicht;
    const heute = "2026-04-20";
    const werte = await hole("monat", heute);
    const offen = offeneArbeit(await openPositions(heute), [], 0);
    expect(werte).toMatchObject({ offen: (await invoiceSummary(heute)).openTotal, ueberfaellig: offen.ueberfaellig.summe, belegeZuPruefen: 1 });
    const buchhaltung = { id: "ina", role: "mitarbeiter", konto: "mitarbeiter", rechte: { buchhaltung: "lesen" } } as const;
    expect((await zahlen.kennzahlen(buchhaltung, "monat", heute)).belegeZuPruefen).toBeNull();
  });
});
