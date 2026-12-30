import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Rechte } from "../../../openbuch/rechte/bereiche.ts";
import { betrachter } from "../../rechte/betrachter.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import { auszugImportieren, auszugZeile, lastschriftFirma } from "../auswertungen/test-lastschriften.ts";

/* Zahlungen, zurückgegebene Lastschriften und Überweisungen in der Zeitleiste (Postgres). Alle Daten sind erfunden */

const LENA = "test-user";
const lena = betrachter({ id: LENA, role: "inhaber" });
const jan = (rechte: Rechte) => betrachter({ id: "nutzer-jan", role: "mitarbeiter", rechte });

describe.skipIf(!testDatabaseUrl)("Zahlungen in der Zeitleiste (Postgres)", () => {
  let sql: postgres.Sql;
  let p: typeof import("./index.ts");
  let bank: typeof import("../bank/index.ts");
  // let: beforeEach legt sie je Test neu an
  let firma: Awaited<ReturnType<typeof lastschriftFirma>>;
  let kontakt: string;

  const zahlungen = async (wer = lena) =>
    (await p.ladeVerlauf(wer, kontakt, { gruppe: "zahlungen", tags: [], nach: null }, today())).eintraege.map(({ titel, detail, betrag, status, pfad }) => ({
      titel,
      detail,
      betrag: betrag?.replaceAll("\u00a0", " "),
      status: status?.art === "wort" ? status.wort : null,
      pfad,
    }));

  beforeAll(async () => {
    sql = await setupTestDb();
    p = await import("./index.ts");
    bank = await import("../bank/index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate openbuch_ueberweisung_posten, openbuch_ueberweisung_vermerke, openbuch_ueberweisungen, sepa_transfer_items, sepa_transfers, documents cascade`;
    firma = await lastschriftFirma(sql, "SKR03", "soll");
    kontakt = (await sql`select id from contacts`)[0]!.id;
  });

  it("nennt eine zurückgegebene Lastschrift so und nicht Erstattung", async () => {
    const umsatzAm = async (tag: string) => (await sql<{ id: string }[]>`select id from bank_transactions where booking_date = ${tag}`)[0]!.id;
    await auszugImportieren([auszugZeile("16.11.26", "SEPA-Lastschrift Sammler", "416,50", true)]);
    await bank.allocateDirectDebitBatch(LENA, await umsatzAm("2026-11-16"));
    await auszugImportieren([auszugZeile("20.11.26", `RUECKLASTSCHRIFT AM04 KD-1042-01 Rechnung ${firma.a.number}`, "-297,50", false)]);
    await bank.allocateDirectDebitReturn(LENA, await umsatzAm("2026-11-20"));
    expect((await zahlungen()).map(({ titel, betrag }) => [titel, betrag])).toEqual([
      ["Lastschrift zurückgegeben", "297,50 €"],
      ["Zahlung erhalten", expect.any(String)],
      ["Zahlung erhalten", expect.any(String)],
    ]);
  });

  describe("Überweisungen", () => {
    const KONTO = { tag: "2026-12-01T09:00:00Z" };
    /** Belege des Kontakts, eine Datei mit Überweisungen dazu, eine freie an ihn, eine Lohnzahlung und eine vorbereitete */
    async function anlegen() {
      const beleg = (
        await sql`insert into documents (sha256, filename, mime_type, size, invoice_number, supplier_contact_id, document_date, gross)
          values (${"a".repeat(64)}, 'beleg.pdf', 'application/pdf', 10, 'LI-7', ${kontakt}, '2026-11-20', 11900) returning id`
      )[0]!.id;
      const datei = (
        await sql`insert into sepa_transfers (bank_account_id, message_id, execution_date, number_of_transactions, control_sum, xml, created_at)
          values (${firma.accountId}, 'HABEN-0000000000000001', '2026-12-04', 3, 100, '<x/>', ${KONTO.tag}) returning id`
      )[0]!.id;
      const frei = (
        await sql`insert into openbuch_ueberweisungen (art, status, empfaenger, iban, betrag, zweck, contact_id, created_by, created_at)
          values ('frei', 'erzeugt', 'Nordwerk', 'DE02120300000000202051', 5000, 'Kaution', ${kontakt}, ${LENA}, ${KONTO.tag}) returning id`
      )[0]!.id;
      const posten = (referenz: string, art: string, betrag: number, zweck: string, ziel: { beleg?: string; frei?: string; lohn?: boolean } = {}) =>
        sql`insert into openbuch_ueberweisung_posten (transfer_id, end_to_end_id, art, ausfuehrung, betrag, empfaenger, iban, zweck, document_id, ueberweisung_id, lohn)
          values (${datei}, ${referenz}, ${art}, '2026-12-04', ${betrag}, 'Nordwerk', 'DE02120300000000202051', ${zweck}, ${ziel.beleg ?? null}, ${ziel.frei ?? null}, ${ziel.lohn ?? false})`;
      await posten("HABEN-00000000000000A1", "beleg", 11_900, "LI-7", { beleg });
      await posten("HABEN-00000000000000A2", "frei", 5_000, "Kaution", { frei });
      // Lohn gehört auch dann nicht hierher, wenn er am selben Beleg hinge
      await posten("HABEN-00000000000000A3", "lohn", 320_000, "Lohn Dezember", { beleg });
      await sql`insert into openbuch_ueberweisungen (art, empfaenger, iban, betrag, zweck, faellig, contact_id, created_by, created_at)
        values ('frei', 'Nordwerk', 'DE02120300000000202051', 7000, 'Miete Januar', '2027-01-05', ${kontakt}, ${LENA}, '2026-12-02T09:00:00Z')`;
      // Auch freie Überweisungen, die zum Lohn gehören, nicht
      const vorschuss = (
        await sql`insert into openbuch_ueberweisungen (art, status, empfaenger, iban, betrag, zweck, lohn, contact_id, created_by)
          values ('frei', 'erzeugt', 'Nordwerk', 'DE02120300000000202051', 30000, 'Vorschuss', true, ${kontakt}, ${LENA}),
            ('frei', 'vorbereitet', 'Nordwerk', 'DE02120300000000202051', 30000, 'Vorschuss', true, ${kontakt}, ${LENA}) returning id`
      )[0]!.id;
      await posten("HABEN-00000000000000A4", "frei", 30_000, "Vorschuss", { frei: vorschuss, lohn: true });
      return beleg;
    }

    it("stehen mit ihrem Stand da, auch die vorbereiteten, nie die mit Lohn", async () => {
      await anlegen();
      await sql`insert into openbuch_ueberweisung_vermerke (end_to_end_id, nicht_ausgefuehrt, created_by) values ('HABEN-00000000000000A2', true, ${LENA})`;
      const eintraege = await zahlungen();
      expect(eintraege).toHaveLength(3);
      expect(eintraege).toEqual(
        expect.arrayContaining([
          { titel: "Überweisung vorbereitet", detail: "Miete Januar · zum 05.01.2027", betrag: "70,00 €", status: null, pfad: "/ueberweisungen" },
          {
            titel: "Überweisung",
            detail: "Beleg LI-7 · zum 04.12.2026 · Geschäftskonto",
            betrag: "119,00 €",
            status: "Erzeugt",
            pfad: "/ueberweisungen/erzeugt?suche=HABEN-00000000000000A1",
          },
          {
            titel: "Überweisung",
            detail: "Kaution · zum 04.12.2026 · Geschäftskonto",
            betrag: "50,00 €",
            status: "Nicht ausgeführt",
            pfad: "/ueberweisungen/erzeugt?suche=HABEN-00000000000000A2",
          },
        ]),
      );
    });

    it("sieht nur, wer Überweisungen sehen darf, und die zu Belegen nur, wer auch Belege sieht", async () => {
      await anlegen();
      const wer = (rechte: Rechte) => zahlungen(jan({ kontakte: "lesen", ...rechte })).then((liste) => liste.map(({ betrag }) => betrag).sort());
      expect(await wer({ belege: "bearbeiten", bank: "bearbeiten", lohn: "bearbeiten" })).toEqual([]);
      expect(await wer({ zahlungen: "lesen" })).toEqual(["50,00 €", "70,00 €"]);
      expect(await wer({ zahlungen: "lesen", belege: "lesen" })).toEqual(["119,00 €", "50,00 €", "70,00 €"]);
    });
  });
});
