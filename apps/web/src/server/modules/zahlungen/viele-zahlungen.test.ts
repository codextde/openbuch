import { beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";
import { ANDERE_IBAN, actor, vorabUmgebung } from "./test-vorab.ts";
import { zahlungUndBeleg } from "./test-zahlung-und-beleg.ts";

const { wartendeLaden } = vi.hoisted(() => ({ wartendeLaden: vi.fn() }));
vi.mock("../bank/openbuch/belege-zur-zahlung.ts", async (original) => {
  const echt = await original<typeof import("../bank/openbuch/belege-zur-zahlung.ts")>();
  const wartendeBelege: typeof echt.wartendeBelege = (...angaben) => {
    wartendeLaden();
    return echt.wartendeBelege(...angaben);
  };
  return { ...echt, wartendeBelege };
});

/** Viele Abbuchungen auf einmal laden die wartenden Belege nicht je Abbuchung, und trotzdem zahlt niemand etwas doppelt. Alle Daten sind erfunden */
describe.skipIf(!testDatabaseUrl)("viele Zahlungen auf einmal (Postgres)", { timeout: 120_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { abbuchung, offenerBeleg } = u;
  const { regel, saldo, buchen } = zahlungUndBeleg(u);
  const offen = async () =>
    (await u.sql`select count(*)::int as n from bank_transactions t where not exists (select 1 from allocations a where a.transaction_id = t.id)`)[0]!.n;
  const bestaetige = (ids: string[]) => u.m.bank.bestaetigeVorschlaege(actor, ids);
  const kauf = (betrag: number, teil: object = {}) =>
    abbuchung(null, { name: "Büro GmbH", zweck: "Stifte", iban: ANDERE_IBAN, betrag, tag: "2026-09-12", ...teil });
  const viele = async (anzahl: number) => {
    for (const i of Array.from({ length: anzahl }, (_, n) => n)) await kauf(1_000 + i);
  };

  beforeEach(async () => {
    // Ein Beleg wartet: Ohne einen gäbe es nichts zu prüfen
    await offenerBeleg(77_700, { supplierName: "Druckerei Nord", invoiceNumber: "D-1" });
    wartendeLaden.mockClear();
  });

  it("eine Regel bucht 120 Abbuchungen mit so vielen Abfragen nach Belegen wie drei Bündel, nicht wie 120", async () => {
    await regel();
    await viele(120);
    expect(await u.m.bank.automatischZuordnen()).toEqual({ gebucht: 120, fehler: [] });
    expect(await offen()).toBe(0);
    expect(wartendeLaden.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it("eine Sammelbestätigung lädt sie gleich oft, ob für 5 oder für 40 Umsätze", async () => {
    await u.m.bank.speichereRegel(
      actor,
      u.m.bank.regelSchema.parse({ name: "Büro", richtung: "ausgang", gegenpartei: "Büro", art: "gebuehren", kategorie: null, steuersatz: null }),
    );
    const zaehle = async (anzahl: number) => {
      const ids: string[] = [];
      for (const i of Array.from({ length: anzahl }, (_, n) => n)) ids.push(await kauf(2_000 + i));
      wartendeLaden.mockClear();
      expect(await bestaetige(ids)).toBe(anzahl);
      return wartendeLaden.mock.calls.length;
    };
    const wenige = await zaehle(5);
    expect(await zaehle(40)).toBe(wenige);
  });

  it("scheitert eine, bleiben die anderen gebucht, und nur sie wird gemeldet", async () => {
    await regel();
    await viele(7);
    const schlecht = await kauf(9_900);
    await u.sql.unsafe(`create function test_scheitert() returns trigger language plpgsql as $$ begin
      if new.transaction_id = '${schlecht}' then raise exception 'geht nicht'; end if; return new; end $$;
      create trigger test_scheitert before insert on allocations for each row execute function test_scheitert()`);
    try {
      const { gebucht, fehler } = await u.m.bank.automatischZuordnen();
      expect([gebucht, fehler.length, await offen()]).toEqual([7, 1, 1]);
      expect(fehler[0]).toContain("Automatische Zuordnung nach Regel");
    } finally {
      await u.sql.unsafe("drop trigger test_scheitert on allocations; drop function test_scheitert()");
    }
  });

  it("zahlt die erste den Beleg, ist die zweite im selben Zug eine doppelte Zahlung", async () => {
    const id = await offenerBeleg();
    await u.m.documents.bookDocument(actor, id);
    await regel();
    const erste = await abbuchung(null, { tag: "2026-09-12" });
    const zweite = await abbuchung(null, { tag: "2026-09-15" });
    const { pruefeGemeinsam, allocateIn } = u.m.bank;
    const { withActor } = await import("../../db/actor.ts");
    const zug = withActor(actor, async (tx) => {
      const document = { kind: "document" as const, transactionId: erste, documentId: id, amount: -11_900 };
      const kategorie = {
        kind: "kategorie" as const,
        transactionId: zweite,
        amount: -11_900,
        kategorie: { kategorie: "buero" as const, steuersatz: 0 as const },
      };
      await pruefeGemeinsam(tx, [document, kategorie]);
      await allocateIn(tx, document);
      await allocateIn(tx, kategorie);
    });
    await expect(zug).rejects.toThrow("zahlt dasselbe noch einmal");
    expect(await saldo("4930")).toBe(10_000);
  });

  it("zeigt die erste, womit ein Lieferant einzieht, wartet die zweite im selben Zug auf ihren Beleg", async () => {
    const KENNUNG = "DE98ZZZ09999999999";
    const gebucht = await offenerBeleg(5_000, { invoiceNumber: "R-70" });
    await buchen(gebucht);
    const wartend = await offenerBeleg(6_000, { invoiceNumber: "R-71", documentDate: "2026-09-10", dueDate: "2026-09-10" });
    const erste = await abbuchung(null, { zweck: "R-70", betrag: 5_000, glaeubiger: KENNUNG, tag: "2026-11-02" });
    // So spät spricht der Name allein nicht mehr für den Beleg
    const zweite = await abbuchung(null, { zweck: "Danke", betrag: 6_000, glaeubiger: KENNUNG, tag: "2026-11-02", iban: ANDERE_IBAN });
    const { pruefeGemeinsam, allocateIn } = u.m.bank;
    const { withActor } = await import("../../db/actor.ts");
    const zug = (reihe: "beleg zuerst" | "nur die zweite") =>
      withActor(actor, async (tx) => {
        const document = { kind: "document" as const, transactionId: erste, documentId: gebucht, amount: -5_000 };
        const gebuehr = { kind: "gebuehren" as const, transactionId: zweite, amount: -6_000 };
        await pruefeGemeinsam(tx, [document, gebuehr]);
        if (reihe === "beleg zuerst") await allocateIn(tx, document);
        await allocateIn(tx, gebuehr);
        throw new Error("zurück");
      });
    await expect(zug("nur die zweite")).rejects.toThrow("zurück");
    await expect(zug("beleg zuerst")).rejects.toThrow("noch nicht gebucht");
    expect((await u.sql`select status from documents where id = ${wartend}`)[0]!.status).not.toBe("gebucht");
  });
});
