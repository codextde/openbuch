import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { GesellschafterEingabe } from "./gesellschafter.ts";

const actor = "test-user";
const PERSON: GesellschafterEingabe = {
  number: 1,
  name: "Erika Mustermann",
  role: "vollhafter",
  person: "natuerlich",
  street: "Musterstraße 1",
  postalCode: "28195",
  city: "Bremen",
  country: "DE",
  taxNumber: "",
  taxOffice: "",
  taxId: "",
  birthDate: null,
  enteredOn: "2026-01-01",
  leftOn: null,
  receivesNotices: false,
};

describe.skipIf(!testDatabaseUrl)("Gesellschafter einer Personengesellschaft (Postgres)", () => {
  let sql: postgres.Sql;
  let stammdaten: typeof import("./index.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");

  beforeAll(async () => {
    sql = await setupTestDb();
    stammdaten = await import("./index.ts");
    auswertungen = await import("../auswertungen/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate journal_lines, journal_entries, openbuch_partner_contributions, openbuch_partner_details, gbr_shares, gbr_partners, company cascade`;
  });

  const firma = (rechtsform: string) => sql`insert into company (id, name, rechtsform, kontenrahmen) values (1, 'Nordlicht', ${rechtsform}, 'SKR03')`;
  const buchung = (partner: number) =>
    sql.begin(async (tx) => {
      const [e] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen, gbr_partner_number)
      values ('2026-02-01', 'Entnahme', 'manuell', gen_random_uuid(), 'SKR03', ${partner}) returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit) values (${e!.id}, '1800', 100, 0), (${e!.id}, '1200', 0, 100)`;
      await tx`update journal_entries set locked_at = now() where id = ${e!.id}`;
    });

  it("legt an, ändert und löst die empfangende Person ab", async () => {
    await firma("ohg");
    await stammdaten.gesellschafterSpeichern(actor, { ...PERSON, receivesNotices: true, neu: true });
    await stammdaten.gesellschafterSpeichern(actor, { ...PERSON, number: 2, name: "Max Muster", receivesNotices: true, neu: true });
    await expect(stammdaten.gesellschafterSpeichern(actor, { ...PERSON, number: 2, name: "Andere", neu: true })).rejects.toThrow("Nummer 2 ist schon vergeben");
    const liste = await stammdaten.gesellschafterListe();
    expect(liste.map((g) => [g.number, g.name, g.receivesNotices])).toEqual([
      [1, "Erika Mustermann", false],
      [2, "Max Muster", true],
    ]);
    const [audit] = await sql`select count(*)::int as n from audit_log where table_name = 'openbuch_partner_details'`;
    expect(audit!.n).toBeGreaterThanOrEqual(3);
  });

  it("Kommanditisten gibt es nur in der KG, mit Haftsumme; der Wechsel zur OHG hält sie nicht zurück", async () => {
    await firma("ohg");
    await expect(stammdaten.gesellschafterSpeichern(actor, { ...PERSON, role: "teilhafter" })).rejects.toThrow("Kommanditisten gibt es nur in einer KG");
    await sql`update company set rechtsform = 'kg'`;
    await stammdaten.gesellschafterSpeichern(actor, PERSON);
    await stammdaten.gesellschafterSpeichern(actor, { ...PERSON, number: 2, name: "Karl Kommanditist", role: "teilhafter" });
    await expect(stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: 1, validFrom: "2026-01-01", agreed: 100, liability: 100 })).rejects.toThrow(
      "§ 171 Abs. 1 HGB",
    );
    await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: 2, validFrom: "2026-01-01", agreed: 50_000_00, liability: 10_000_00 });
    await stammdaten.vereinbarteEinlageSpeichern(actor, { partnerNumber: 2, validFrom: "2027-01-01", agreed: 60_000_00, liability: 10_000_00 });
    const karl = (await stammdaten.gesellschafterListe())[1]!;
    expect(stammdaten.einlageAm(karl, "2025-12-31")).toEqual({ agreed: 0, liability: null });
    expect(stammdaten.einlageAm(karl, "2026-12-31")).toEqual({ agreed: 50_000_00, liability: 10_000_00 });
    expect(stammdaten.einlageAm(karl, "2027-06-30").agreed).toBe(60_000_00);
    const input = stammdaten.companySchema.parse({ ...(await stammdaten.loadCompany()), rechtsform: "ohg" });
    await expect(auswertungen.saveCompany(actor, input, "2026-06-01")).rejects.toThrow("Karl Kommanditist ist Kommanditist");
    // Ausgeschieden steht er dem Wechsel nicht mehr im Weg, seine Daten lassen sich weiter pflegen
    const ausgeschieden = { ...PERSON, number: 2, name: "Karl Kommanditist", role: "teilhafter" as const, leftOn: "2026-05-31" };
    await stammdaten.gesellschafterSpeichern(actor, ausgeschieden);
    await auswertungen.saveCompany(actor, input, "2026-06-01");
    expect((await stammdaten.loadCompany()).rechtsform).toBe("ohg");
    await stammdaten.gesellschafterSpeichern(actor, { ...ausgeschieden, city: "Bremerhaven" });
  });

  it("die Rolle steht mit der ersten Buchung fest, der Wechsel OHG zu KG geht weiter", async () => {
    await firma("ohg");
    await stammdaten.gesellschafterSpeichern(actor, PERSON);
    await buchung(1);
    await sql`update company set rechtsform = 'kg'`;
    await expect(stammdaten.gesellschafterSpeichern(actor, { ...PERSON, role: "teilhafter" })).rejects.toThrow("neuen Nummer");
    await expect(sql`update company set rechtsform = 'gbr'`).rejects.toThrow("vor der ersten Buchung");
    await expect(sql`update company set kontenrahmen = 'SKR04'`).rejects.toThrow();
    await expect(sql`update company set rechtsform = 'gmbh'`).rejects.toThrow("vor der ersten Buchung");
  });

  it("eine Partnerschaft hat nur natürliche Personen (§ 1 Abs. 1 PartGG)", async () => {
    await firma("partg");
    await expect(stammdaten.gesellschafterSpeichern(actor, { ...PERSON, person: "koerperschaft" })).rejects.toThrow("§ 1 Abs. 1 PartGG");
  });
});
