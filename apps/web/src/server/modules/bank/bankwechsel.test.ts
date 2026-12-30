import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { dkbCsv } from "./test-kontoauszug.ts";

const actor = "test-user";
const ALT = "DE02120300000000202051";
const NEU = "DE75512108001245126199";
const TELEKOM = "DE12500105170648489890";
const HEUTE = "2026-12-01";

describe.skipIf(!testDatabaseUrl)("Bank wechseln (Postgres)", () => {
  let bank: typeof import("./index.ts");
  let sql: postgres.Sql;
  let id: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
  }, 30_000);
  afterAll(() => sql?.end());

  beforeEach(async () => {
    await leeren(sql)`truncate bank_accounts, bankverbindungen, contacts, journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, iban, bank, bic)
      values (1, 'Nordlicht Software', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR03', 'ist', ${ALT}, 'DKB', 'BYLADEM1001')`;
    ({ accountId: id } = await bank.importStatement(actor, dkbCsv([["30.10.26", "Telefon AG", "Vertrag 1", "-40,00"]], ALT), null));
  });

  const wechseln = (rest: Partial<Parameters<typeof bank.bankWechseln>[1]> = {}) =>
    bank.bankWechseln(
      actor,
      { id, iban: "DE75 5121 0800 1245 1261 99", ab: "2026-11-15", rechnungen: true, bank: "Neue Bank", bic: "SOGEDEFF", ...rest },
      HEUTE,
    );

  it("behält das Konto, stellt die Firmendaten um und erkennt Dubletten über beide IBANs", async () => {
    await wechseln();
    const [konto] = await sql`select iban from bank_accounts`;
    expect(konto!.iban).toBe(NEU);
    expect((await sql`select iban, bank, bic from company`)[0]).toEqual({ iban: NEU, bank: "Neue Bank", bic: "SOGEDEFF" });

    const alt = await bank.importStatement(
      actor,
      dkbCsv(
        [
          ["30.10.26", "Telefon AG", "Vertrag 1", "-40,00"],
          ["10.11.26", "Kunde", "Rest", "10,00"],
        ],
        ALT,
      ),
      null,
    );
    expect(alt).toMatchObject({ accountId: id, added: 1, skipped: 1 });
    const neu = await bank.importStatement(
      actor,
      dkbCsv(
        [
          ["10.11.26", "Kunde", "Rest", "10,00"],
          ["20.11.26", "Kunde", "Neu", "20,00"],
        ],
        NEU,
      ),
      id,
    );
    expect(neu).toMatchObject({ accountId: id, added: 1, skipped: 1 });
    expect(await sql`select id from bank_accounts`).toHaveLength(1);
    await expect(bank.createAccount(actor, { name: "Zweites", iban: ALT, purpose: "geschaeft" })).rejects.toThrow("hatte früher das Konto");
  });

  it("verbindet Umbuchungen, die noch die alte IBAN nennen", async () => {
    const [ziel] = await sql<
      { id: string }[]
    >`insert into bank_accounts (name, purpose, iban) values ('Tagesgeld', 'ruecklage', 'DE89370400440532013000') returning id`;
    await wechseln();
    const [lauf] = await sql<{ id: string }[]>`select import_id as id from bank_transactions limit 1`;
    const umsatz = async (konto: string, betrag: number, gegen: string) =>
      (
        await sql<
          { id: string }[]
        >`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, dedup_hash)
          values (${konto}, ${lauf!.id}, '2026-11-20', ${betrag}, 'Nordlicht Software', ${gegen}, 'Rücklage', ${`${konto}${betrag}`}) returning id`
      )[0]!.id;
    const ab = await umsatz(id, -5_000, "DE89370400440532013000");
    const zu = await umsatz(ziel!.id, 5_000, ALT);
    expect((await bank.ownAccounts()).map((k) => [k.name, k.iban])).toContainEqual([expect.any(String), ALT]);
    await bank.allocateTransfer(actor, { transactionId: ab, counterpartId: zu });
    expect(await sql`select 1 from allocations where kind = 'geldtransit'`).toHaveLength(2);
  });

  it("kennt den Stand auch zu Rechnungen mit der alten IBAN, bevor es eine Zahlungserinnerung vorbereitet", async () => {
    const stand = async (iban: string) => (await bank.mahnBankstand.umsaetzeBis([iban]))(iban, "2026-10-30");
    const vorher = await stand(ALT);
    expect(vorher).not.toBeNull();
    await wechseln();
    expect(await stand("DE02 1203 0000 0000 2020 51")).toBe(vorher);
    await bank.importStatement(actor, dkbCsv([["20.11.26", "Kunde", "Neu", "20,00"]], NEU), id);
    expect(await stand(ALT)).toBe(await stand(NEU));
  });

  it("prüft IBAN, Tag und Reihenfolge und nimmt den letzten Wechsel zurück", async () => {
    await expect(wechseln({ iban: "DE00" })).rejects.toThrow("IBAN ist ungültig");
    await expect(wechseln({ iban: ALT })).rejects.toThrow("bisherige IBAN");
    await expect(wechseln({ ab: "2026-12-02" })).rejects.toThrow("Zukunft");
    await wechseln({ rechnungen: false });
    expect((await sql`select iban from company`)[0]!.iban).toBe(ALT);
    await expect(wechseln({ iban: TELEKOM, ab: "2026-11-14" })).rejects.toThrow("Der vorige Wechsel");
    await expect(wechseln({ iban: ALT, ab: "2026-11-20" })).rejects.toThrow("hatte früher");
    await bank.bankwechselZuruecknehmen(actor, id);
    expect((await sql`select iban from bank_accounts`)[0]!.iban).toBe(ALT);
    await expect(bank.bankwechselZuruecknehmen(actor, id)).rejects.toThrow("keinen früheren");
  });

  it("nennt Zahlungspartner mit Kontakt, merkt sich den Haken je IBAN und schreibt den Brief", async () => {
    await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, type, dedup_hash)
      select ${id}, import_id, '2026-11-02', -4000, 'Telefon AG', ${TELEKOM}, 'Lastschrift', 'x' from bank_transactions limit 1`;
    await sql`insert into contacts (name, email) values ('Telefon AG', 'service@example.com')`;
    expect((await bank.bankwechselStand(id, HEUTE))!.partner.every((p) => p.mitteilung === null)).toBe(true);
    await wechseln();
    const partner = `einzug:${TELEKOM}`;
    await bank.partnerErledigt(actor, { id, partner, erledigt: true });
    const stand = (await bank.bankwechselStand(id, HEUTE))!;
    expect(stand).toMatchObject({ frueher: [{ iban: ALT, bis: "2026-11-14" }], aufRechnungen: true });
    const telefon = stand.partner.find((p) => p.schluessel === partner)!;
    expect(telefon).toMatchObject({ erledigt: true, kontakt: { email: "service@example.com" } });
    expect(telefon.mitteilung!.text).toContain("ab dem 15.11.2026");
    expect((await bank.bankwechselBrief(id, partner, HEUTE))!.pdf.length).toBeGreaterThan(1_000);
    expect(await bank.bankwechselBrief(id, "zahler:unbekannt", HEUTE)).toBeNull();
    await bank.partnerErledigt(actor, { id, partner, erledigt: false });
    expect((await bank.bankwechselStand(id, HEUTE))!.partner.some((p) => p.erledigt)).toBe(false);
  });

  it("lässt Konten aus der Summe heraus und erzeugt den Code zum Einzahlen", async () => {
    await bank.summeSetzen(actor, []);
    expect((await bank.listAccounts()).map((k) => k.inSumme)).toEqual([false]);
    await bank.summeSetzen(actor, [id]);
    expect((await bank.listAccounts()).map((k) => k.inSumme)).toEqual([true]);
    expect((await bank.einzahlungsCode({ id, betrag: 5_000, zweck: "Privateinlage" })).svg).toContain("<svg");
  });
});
