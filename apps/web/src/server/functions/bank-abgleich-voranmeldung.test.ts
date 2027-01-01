import { beforeEach, describe, expect, it, vi } from "vitest";
import { actor, firma, rechnung, umgebung, umsatz } from "../modules/auswertungen/test-korrektur-ausbuchung.ts";
import { leeren, testDatabaseUrl } from "../test-db.ts";

/*
 * Mehrere Posten, die Sammelbuchung auf eine Kategorie und eine Zahlung ohne Bank fragen vor einer Buchung in eine abgegebene
 * Voranmeldung wie der übrige Bankabgleich (#4413, bank-voranmeldung-frage.test.ts). Alle Daten sind erfunden.
 */

vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));

const rufe = (fn: unknown, data: object, voranmeldungen?: string[]) =>
  (fn as (args: object) => Promise<unknown>)({ data: { ...data, voranmeldungen }, context: { user: { id: actor, name: "Kim Beispiel" } } });

describe.skipIf(!testDatabaseUrl)("Rückfrage zur abgegebenen Voranmeldung im Bankabgleich von OpenBuch (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const zuordnungen = async () => (await u.sql`select id from allocations`).length;
  const september = (umsatzsteuer: number) => [{ year: 2026, month: 9, umsatzsteuer, vorsteuer: 0 }];
  const fragtErst = async (fn: unknown, data: object, umsatzsteuer: number) => {
    const vorher = await zuordnungen();
    expect(await rufe(fn, data)).toEqual({ status: "voranmeldung", betroffen: september(umsatzsteuer) });
    expect(await zuordnungen()).toBe(vorher);
    expect(await rufe(fn, data, ["2026-09"])).not.toMatchObject({ status: "voranmeldung" });
    expect(await zuordnungen()).toBeGreaterThan(vorher);
  };

  beforeEach(async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await leeren(u.sql)`truncate vat_returns cascade`;
    await u.sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 9, 'sent', 'manuell', now(), now())`;
  });

  it("ein Umsatz zu mehreren Rechnungen", async () => {
    const { ordneMehrereZuFn } = await import("./bank-abgleich.ts");
    const [a, b] = [await rechnung(u, [{ netto: 10_000, satz: 1900 }]), await rechnung(u, [{ netto: 20_000, satz: 1900 }])];
    const transactionId = await umsatz(u, 35_700, "2026-09-20");
    const teile = [a, b].map(({ id, gross }) => ({ kind: "invoice", invoiceId: id, amount: gross }));
    await fragtErst(ordneMehrereZuFn, { transactionId, offen: 35_700, teile }, 5_700);
  });

  it("eine Zahlung auf das private Konto", async () => {
    const { privatZahlenFn } = await import("./openbuch-ohne-datei.ts");
    const { id } = await rechnung(u, [{ netto: 10_000, satz: 1900 }]);
    await fragtErst(privatZahlenFn, { id: crypto.randomUUID(), invoiceId: id, datum: "2026-09-20", betrag: 11_900 }, 1_900);
  });

  it("die Sammelbuchung bucht die übrigen Umsätze und nennt, was eine Voranmeldung ändert", async () => {
    const { kategorisiereUmsaetzeFn } = await import("./bank-abgleich.ts");
    const [gemeldet, auch, offen] = [await umsatz(u, 11_900, "2026-09-20"), await umsatz(u, 1_190, "2026-09-21"), await umsatz(u, 2_380, "2026-10-02")];
    const data = { transactionIds: [gemeldet, auch, offen], kategorie: { kategorie: "erloese", steuersatz: 1900 } };
    expect(await rufe(kategorisiereUmsaetzeFn, data)).toEqual({
      erledigt: 1,
      fehler: [
        expect.objectContaining({ id: gemeldet, voranmeldungen: september(1_900) }),
        expect.objectContaining({ id: auch, grund: expect.stringContaining("September 2026"), voranmeldungen: september(190) }),
      ],
    });
    expect(await u.sql`select transaction_id from allocations`).toEqual([{ transaction_id: offen }]);
    expect(await rufe(kategorisiereUmsaetzeFn, { ...data, transactionIds: [gemeldet, auch] }, ["2026-09"])).toEqual({ erledigt: 2, fehler: [] });
  });

  it("ohne Umsatzsteuer bucht die Sammelbuchung ohne Rückfrage", async () => {
    const { kategorisiereUmsaetzeFn } = await import("./bank-abgleich.ts");
    const data = { transactionIds: [await umsatz(u, -1_000, "2026-09-20")], kategorie: "gebuehren" };
    expect(await rufe(kategorisiereUmsaetzeFn, data)).toEqual({ erledigt: 1, fehler: [] });
  });

  it("eine Einnahme ohne Rechnung fragt bei Soll gleich beim Erfassen", async () => {
    const { einnahmeErfassenFn } = await import("./openbuch-ohne-datei.ts");
    const { einnahmeSchema } = await import("../modules/rechnungen/index.ts");
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const angaben = einnahmeSchema.parse({
      ...{ art: "einnahme", datum: "2026-09-20", kontaktId: null, wofuer: "Tageseinnahme Markt" },
      ...{ behandlung: "regulaer", betraege: [{ satz: 1900, brutto: 11_900 }] },
    });
    const rechnungen = async () => (await u.sql`select id from invoices`).length;
    expect(await rufe(einnahmeErfassenFn, { angaben, file: null })).toEqual({ status: "voranmeldung", betroffen: september(1_900) });
    expect(await rechnungen()).toBe(0);
    expect(await rufe(einnahmeErfassenFn, { angaben, file: null }, ["2026-09"])).toMatchObject({ status: "final" });
    expect(await rechnungen()).toBe(1);
  });

  it("die Lohnbuchung eines Lohnbüros mit Firmenwagen", async () => {
    const { lohnbuchungBuchenFn } = await import("./lohnbuero.ts");
    const { HINWEIS_ARTEN, lohnbuchungSchema } = await import("../modules/lohnbuero/index.ts");
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll", rechtsform: "gmbh" });
    const angaben = lohnbuchungSchema.parse({
      ...{ id: crypto.randomUUID(), monat: "2026-09", zahltag: "2026-09-30", gesehen: [...HINWEIS_ARTEN] },
      zeilen: [
        { art: "gehaelter", betrag: 111_900 },
        { art: "sachbezugKfz", betrag: 11_900 },
        { art: "netto", betrag: 100_000 },
      ],
    });
    const gebucht = async () => (await u.sql`select id from openbuch_lohnbuchungen`).length;
    expect(await rufe(lohnbuchungBuchenFn, { angaben, dateien: [] })).toEqual({ status: "voranmeldung", betroffen: september(1_900) });
    expect(await gebucht()).toBe(0);
    expect(await rufe(lohnbuchungBuchenFn, { angaben, dateien: [] }, ["2026-09"])).toEqual({ ok: true, id: angaben.id });
    expect(await gebucht()).toBe(1);
  });
});
