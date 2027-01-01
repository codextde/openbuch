import { camtBericht, type FintsTestbank, startFintsTestbank } from "@haben/import/fints-testbank";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, ohneTrigger, setupTestDb, testDatabaseUrl } from "../../../test-db.ts";

const PRODUKT = "HABENTESTPRODUKT01";
const ACTOR = "test-user";
const IBAN = "DE02120300000000202051";
type Buchung = { tag: string; betrag: string; name: string; zweck: string; ref: string };
const buchung = (tag: string, betrag: string): Buchung => ({ tag, betrag, name: "Muster GmbH", zweck: `Zahlung ${tag}`, ref: `R-${tag}` });

/** Ab wann ein Abruf über FinTS alle Umsätze kennt, auch wenn am Anfang keiner war (#4348); die Bank gibt 90 Tage zurück heraus */
describe.skipIf(!testDatabaseUrl)("Beginn eines Abrufs über FinTS (Postgres)", () => {
  let abruf: typeof import("../fints-abruf.ts");
  let bankstand: typeof import("../mahn-bankstand.ts").mahnBankstand;
  let kontostand: typeof import("../kontostand.ts");
  let sql: postgres.Sql;
  let bank: FintsTestbank;

  beforeAll(async () => {
    sql = await setupTestDb();
    process.env.FINTS_PRODUKT_ID = PRODUKT;
    bank = await startFintsTestbank({ produktId: PRODUKT, bankname: "Testbank", konten: [{ iban: IBAN, nummer: "0000202051", name: "Girokonto" }] });
    bank.zustand.camt = true;
    abruf = await import("../fints-abruf.ts");
    ({ mahnBankstand: bankstand } = await import("../mahn-bankstand.ts"));
    kontostand = await import("../kontostand.ts");
  });
  afterAll(async () => {
    await bank?.schliessen();
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate fints_connections, bank_accounts, bank_imports, bank_transactions cascade`;
  });

  /** Ein Bericht zum Tag des Abrufs mit dem Saldo davor; ohne Umsätze nennt die Bank keinen */
  const liefert = (tag: string, saldo: string, buchungen: Buchung[]) => {
    bank.zustand.camtXml = { [IBAN]: [camtBericht(IBAN, buchungen.length > 0 ? { saldo, tag, buchungen } : { tag })] };
  };
  /** Der Mahnlauf glaubt einem Import nichts nach dem Tag, an dem er entstand; hier ist das der Tag des Abrufs */
  const amTag = (tag: string) =>
    ohneTrigger(sql, (tx) => tx`update bank_imports set created_at = ${`${tag}T08:00:00Z`} where created_at = (select max(created_at) from bank_imports)`);

  async function verbinden(today: string, saldo: string, buchungen: Buchung[]) {
    const fints = await import("../fints.ts");
    const vorgang = await import("../fints-vorgang.ts");
    liefert(today, saldo, buchungen);
    const wahl = await fints.fintsVerbinden(ACTOR, { blz: "12030000", url: bank.url, benutzer: "max", pin: "12345" }, today);
    if (wahl.art !== "verfahren") throw new Error("Verfahren erwartet");
    expect(await vorgang.vorgangFortsetzen(ACTOR, wahl.vorgang, { verfahren: 921 })).toMatchObject({ art: "fertig", ok: true });
    await amTag(today);
  }
  async function abrufen(today: string, saldo: string, buchungen: Buchung[]) {
    liefert(today, saldo, buchungen);
    const [verbindung] = await sql`select id from fints_connections`;
    expect(await abruf.fintsAbrufen(ACTOR, verbindung!.id, today)).toMatchObject({ art: "fertig", ok: true });
    await amTag(today);
  }
  const bis = async (rechnungVom: string) => (await bankstand.umsaetzeBis([IBAN]))(IBAN, rechnungVom);

  it("hält ruhige Tage vor dem ersten Umsatz und nach einem Abruf ohne Umsätze nicht für einen fehlenden Auszug", async () => {
    await verbinden("2026-01-20", "100,00", [buchung("2026-01-07", "100,00")]);
    await abrufen("2026-02-05", "", []);
    await abrufen("2026-02-20", "200,00", [buchung("2026-02-16", "50,00")]);
    await abrufen("2026-03-06", "250,00", [buchung("2026-03-02", "20,00")]);
    // Gefragt hat OpenBuch ab dem 1. Januar: Davor weiß es nichts
    expect(await bis("2025-12-20")).toBeNull();
    for (const rechnungVom of ["2026-01-02", "2026-01-07", "2026-01-21", "2026-02-10"]) expect(await bis(rechnungVom)).toBe("2026-03-06");

    const [konto] = await sql`select id from bank_accounts`;
    expect(await kontostand.kontoStandAm(konto!.id, "2025-12-31")).toEqual({ stand: 10_000, grund: null });
    expect(await kontostand.kontoStandAm(konto!.id, "2026-02-18")).toEqual({ stand: 25_000, grund: null });
  });

  it("zählt nur so weit zurück, wie die Bank Umsätze herausgibt: Was älter ist, kann fehlen", async () => {
    await verbinden("2026-10-28", "100,00", [buchung("2026-09-01", "100,00")]);
    expect(await bis("2026-07-15")).toBeNull();
    expect(await bis("2026-08-05")).toBe("2026-10-28");
  });
});
