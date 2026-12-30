import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { auswahlAus } from "./test-auswahl.ts";

const FINANZAMT = "DE02120300000000202051";
const GEMEINDE = "DE23750500000000123456";
const actor = "test-user";
// Montag
const now = new Date("2026-11-02T08:00:00Z");

describe.skipIf(!testDatabaseUrl)("Steuern per Überweisung (Postgres)", () => {
  let zahlungen: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  let sql: postgres.Sql;
  let konto: { id: string };

  beforeAll(async () => {
    sql = await setupTestDb();
    zahlungen = await import("./index.ts");
    bank = await import("../bank/index.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    // vat_items_since: Der Stichtag der offenen Posten ist der Tag der Migration und läge hier nach den Voranmeldungen
    await leeren(
      sql,
    )`truncate vat_items_since, openbuch_steuerwege, openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, vat_extensions,
      vat_frequencies, vat_returns, sepa_transfer_items, sepa_transfers, allocations, bank_transactions, bank_imports, bank_accounts, journal_lines,
      journal_entries, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Müller & Söhne Design', 'Musterstraße 1', '93047', 'Regensburg', 'a@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
    konto = await bank.createAccount(actor, { name: "Geschäftskonto", iban: "DE89370400440532013000" });
  });

  const weg = (teil: object) =>
    zahlungen.steuerwegSpeichern(
      actor,
      zahlungen.steuerwegSchema.parse({
        steuer: "ust",
        ueberweisung: true,
        ab: "2026-10-01",
        empfaenger: "Finanzamt Regensburg",
        iban: FINANZAMT,
        kennung: "198/113/10010",
        ...teil,
      }),
    );

  /** Gesendete Voranmeldung mit Zahllast in Cent */
  async function gesendet(month: number, kz83: number, sentAt: string) {
    const [r] = await sql`insert into vat_returns (year, month, kz81, kz83, status, source, sent_at, locked_at)
      values (2026, ${month}, ${kz83 * 5}, ${kz83}, 'sent', 'manuell', ${sentAt}, ${sentAt}) returning id`;
    return r!.id as string;
  }

  const zeilen = async (zeitpunkt = now) => (await zahlungen.vorbereiteteZahlungen(zeitpunkt)).filter((z) => z.art === "steuer");
  const erzeugen = async (key: string) =>
    zahlungen.ueberweisungsdateiErzeugen(
      actor,
      zahlungen.auswahlSchema.parse({ bankAccountId: konto.id, executionDate: "2026-11-02", terminJeZahlung: true, items: auswahlAus(await zeilen(), [key]) }),
      now,
    );

  it("schlägt ohne Umstellung nichts vor und danach jede offene Zahllast ab dem gewählten Tag", async () => {
    await gesendet(8, 7_000, "2026-09-09T08:00:00Z");
    const september = await gesendet(9, 19_000, "2026-10-20T08:00:00Z");
    expect(await zeilen()).toEqual([]);
    await weg({});
    const [zeile, ...weitere] = await zeilen();
    // August war vor dem gewählten Tag fällig: das hat das Finanzamt eingezogen
    expect(weitere).toEqual([]);
    expect(zeile).toMatchObject({
      key: `steuer:ust:${september}`,
      titel: "Umsatzsteuer September 2026",
      betrag: 19_000,
      empfaenger: "Finanzamt Regensburg",
      zweck: "198/113/10010 USt 09/2026",
      problem: null,
      ausfuehrung: "2026-11-02",
    });
    const [ueberweisen] = await zahlungen.voranmeldungenUeberweisen([september], now);
    expect(ueberweisen!.code).toMatchObject({ iban: FINANZAMT, betrag: 19_000, zweck: "198/113/10010 USt 09/2026", svg: expect.stringContaining("<svg") });
  });

  it("überweist eine Voranmeldung genau einmal, auch bei zwei Klicks zugleich", async () => {
    const id = await gesendet(9, 19_000, "2026-10-20T08:00:00Z");
    await weg({});
    const versuche = await Promise.allSettled([erzeugen(`steuer:ust:${id}`), erzeugen(`steuer:ust:${id}`)]);
    expect(versuche.map((v) => v.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await zeilen()).toEqual([]);
    const [posten] = await zahlungen.erzeugteUeberweisungen({});
    expect(posten).toMatchObject({ art: "steuer", steuer: `ust:${id}`, betrag: 19_000 });
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.endToEndId, vermerk: "nicht_ausgefuehrt" });
    expect(await zeilen()).toHaveLength(1);
  });

  it("zählt eine Überweisung zur ersetzten Voranmeldung für die, die sie ersetzen", async () => {
    await weg({ ab: "2026-08-01" });
    // Als Quartal gesendet und überwiesen, dann stellte sich heraus: Es gelten Monate
    const [quartal] = await sql`insert into vat_returns (year, month, kz81, kz83, status, source, sent_at, locked_at)
      values (2026, 43, 95000, 19000, 'sent', 'manuell', '2026-10-09T08:00:00Z', '2026-10-09T08:00:00Z') returning id`;
    await erzeugen(`steuer:ust:${quartal!.id}`);
    await sql`insert into openbuch_ust_ersetzt (vat_return_id, ersetzt, created_by) values (${quartal!.id}, true, ${actor})`;
    const august = await gesendet(8, 7_000, "2026-10-12T08:00:00Z");
    const september = await gesendet(9, 15_000, "2026-10-12T08:00:00Z");
    // 190 € sind unterwegs: Sie decken August ganz und September zum Teil
    expect((await zeilen()).map((z) => [z.key, z.betrag])).toEqual([[`steuer:ust:${september}`, 3_000]]);
    await expect(erzeugen(`steuer:ust:${august}`)).rejects.toThrow("nicht mehr offen");
    const [posten] = await zahlungen.erzeugteUeberweisungen({});
    await zahlungen.ausfuehrungVermerken(actor, { endToEndId: posten!.endToEndId, vermerk: "nicht_ausgefuehrt" });
    expect((await zeilen()).map((z) => z.betrag).sort()).toEqual([15_000, 7_000]);
  });

  it("bereitet Vorauszahlungen laut Bescheid vor, so früh, dass sie am Termin da sind", async () => {
    await weg({ steuer: "est", betrag: 120_000, soli: 6_600 });
    await weg({ steuer: "gewst", empfaenger: "Stadt Regensburg", iban: GEMEINDE, kennung: "K-77", betrag: 50_000 });
    expect((await zeilen()).map((z) => [z.titel, z.faellig, z.ausfuehrung, z.betrag, z.zweck])).toEqual([
      ["Gewerbesteuer-Vorauszahlung", "2026-11-16", "2026-11-13", 50_000, "K-77 GewSt-Vorauszahlung 4. Vj. 2026"],
      ["Einkommensteuer-Vorauszahlung", "2026-12-10", "2026-12-09", 126_600, "198/113/10010 ESt-Vorauszahlung 4. Vj. 2026 ESt 1.200,00 SolZ 66,00"],
    ]);
    await erzeugen("steuer:gewst:2026-11-16");
    expect((await zeilen()).map((z) => z.key)).toEqual(["steuer:est:2026-12-10"]);
    // Ohne Betrag keine Vorauszahlung
    await weg({ steuer: "est", betrag: 0, soli: 0 });
    expect(await zeilen()).toEqual([]);
  });

  it("überweist die angemeldete Sondervorauszahlung zur ersten Voranmeldung des Jahres", async () => {
    await sql`insert into vat_extensions (year, active, sondervorauszahlung) values (2027, true, 80_000)`;
    await weg({});
    const [zeile] = await zeilen(new Date("2027-01-20T08:00:00Z"));
    expect(zeile).toMatchObject({ key: "steuer:svz:2027", betrag: 80_000, faellig: "2027-02-10", zweck: "198/113/10010 USt-Sondervorauszahlung 2027" });
  });

  it("nimmt Überweisung nur mit Konto und Steuernummer an und zeigt Vorgaben aus den Firmendaten", async () => {
    expect(zahlungen.steuerwegSchema.safeParse({ steuer: "ust", ueberweisung: true, ab: "2026-10-01" }).success).toBe(false);
    expect(zahlungen.steuerwegSchema.safeParse({ steuer: "ust", ueberweisung: false, ab: "2026-10-01" }).success).toBe(true);
    const liste = await zahlungen.steuerwegeListe(now);
    expect(liste.map((s) => s.steuer)).toEqual(["ust", "est", "gewst"]);
    expect(liste[0]).toMatchObject({ ueberweisung: false, kennung: "198/113/10010", empfaenger: expect.stringMatching(/finanzamt/i) });
  });
});
