import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, dkbCsv, firma } from "../liquiditaet/test-liquiditaet.ts";
import { auswahlAus } from "./test-auswahl.ts";

const HEUTE = "2026-11-20";
const now = new Date("2026-11-20T09:00:00Z");
const GIRO = "DE89370400440532013000";
const RUECKLAGE = "DE75512108001245126199";

describe.skipIf(!testDatabaseUrl)("Topf aufs Rücklagekonto überweisen (Postgres)", () => {
  let sql: postgres.Sql;
  let bank: typeof import("../bank/index.ts");
  let liquiditaet: typeof import("../liquiditaet/index.ts");
  let z: typeof import("./index.ts");
  let topfId: string;
  let giro: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../bank/index.ts");
    liquiditaet = await import("../liquiditaet/index.ts");
    z = await import("./index.ts");
  });
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await sql`delete from openbuch_ueberweisungen where status = 'vorbereitet'`;
    await sql`delete from openbuch_toepfe`;
    await bank.importStatement(ACTOR, dkbCsv([["10.11.26", "Kundin", `Eingang ${crypto.randomUUID()}`, "1000,00"]], `${crypto.randomUUID()}.csv`), null);
    const [erstes] = await sql<{ id: string }[]>`select id from bank_accounts where purpose = 'geschaeft' order by created_at desc limit 1`;
    giro = erstes!.id;
    await sql`update bank_accounts set iban = ${GIRO} where id = ${giro}`;
    const [zweites] = await sql<{ id: string }[]>`insert into bank_accounts (name, purpose, iban) values ('Tagesgeld', 'ruecklage', ${RUECKLAGE}) returning id`;
    topfId = await liquiditaet.topfSpeichern(
      ACTOR,
      {
        ...{ id: null, name: "Steuern", ziel: null, kontoId: zweites!.id, ab: "2026-11-01", art: "prozent", satz: 3_000, betrag: null },
        ...{ konten: [], kontakte: [], arten: [], aktiv: true },
      } as Parameters<typeof liquiditaet.topfSpeichern>[1],
      HEUTE,
    );
  });

  const topf = async () => (await liquiditaet.topfBericht(HEUTE)).toepfe[0]!;
  const vorbereiten = () => z.topfUeberweisungVorbereiten(ACTOR, { topfId, vonKontoId: giro });

  it("legt eine Umbuchung an und leert den Topf erst mit der Abbuchung im Kontoauszug", async () => {
    expect((await topf()).stand).toBe(30_000);
    const id = await vorbereiten();
    const zeilen = await z.vorbereiteteZahlungen(now);
    expect(zeilen.find((x) => x.key === `eigen:${id}`)).toMatchObject({ betrag: 30_000, iban: RUECKLAGE, zweck: "Rücklage Steuern", vonKonto: { id: giro } });
    expect(await topf()).toMatchObject({ stand: 30_000, unterwegs: [{ ueberweisungId: id, betrag: 30_000, vorbereitet: true }] });
    await expect(liquiditaet.topfBewegen(ACTOR, { topfId, betrag: -100, notiz: "" }, HEUTE)).rejects.toThrow("stehen schon in einer Überweisung");

    const items = auswahlAus(zeilen, [`eigen:${id}`]);
    await z.ueberweisungsdateiErzeugen(ACTOR, z.auswahlSchema.parse({ bankAccountId: giro, executionDate: HEUTE, items }), now);
    expect(await topf()).toMatchObject({ stand: 30_000, unterwegs: [{ vorbereitet: false }] });
    await expect(vorbereiten()).rejects.toThrow("schon eine Überweisung");

    const [posten] = await sql<{ end_to_end_id: string }[]>`select end_to_end_id from openbuch_ueberweisung_posten where ueberweisung_id = ${id}`;
    await sql`insert into bank_transactions (bank_account_id, import_id, booking_date, amount, counterparty_name, counterparty_iban, purpose, end_to_end_id, dedup_hash)
      values (${giro}, (select id from bank_imports limit 1), current_date + 1, -30000, 'Ich', ${RUECKLAGE}, 'Rücklage', ${posten!.end_to_end_id}, ${crypto.randomUUID()})`;
    expect(await topf()).toMatchObject({ stand: 0, unterwegs: [] });
  });

  it("zwei gleichzeitige Klicks bereiten eine Überweisung vor; gelöscht ist das Geld wieder frei", async () => {
    const beide = await Promise.allSettled([vorbereiten(), vorbereiten()]);
    expect(beide.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [u] = await sql<{ id: string }[]>`select id from openbuch_ueberweisungen where art = 'eigen' and status = 'vorbereitet'`;
    await z.vorbereiteteLoeschen(ACTOR, [u!.id]);
    expect(await topf()).toMatchObject({ stand: 30_000, unterwegs: [] });
    await vorbereiten();
  });

  it("eine nicht ausgeführte lässt das Geld im Topf und kann noch einmal vorbereitet werden", async () => {
    const id = await vorbereiten();
    const items = auswahlAus(await z.vorbereiteteZahlungen(now), [`eigen:${id}`]);
    await z.ueberweisungsdateiErzeugen(ACTOR, z.auswahlSchema.parse({ bankAccountId: giro, executionDate: HEUTE, items }), now);
    const [posten] = await sql<{ end_to_end_id: string }[]>`select end_to_end_id from openbuch_ueberweisung_posten where ueberweisung_id = ${id}`;
    const vermerk = (wie: "nicht_ausgefuehrt" | "ausgefuehrt") =>
      z.ausfuehrungVermerken(ACTOR, z.vermerkSchema.parse({ endToEndId: posten!.end_to_end_id, vermerk: wie }));
    await vermerk("nicht_ausgefuehrt");
    expect(await topf()).toMatchObject({ stand: 30_000, unterwegs: [] });
    await vermerk("ausgefuehrt");
    expect(await topf()).toMatchObject({ stand: 0 });
  });
});
