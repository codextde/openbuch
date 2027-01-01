import { beforeEach, describe, expect, it, vi } from "vitest";
import { mitKontierung } from "../modules/belege/test-kontierung.ts";
import { actor, vorabUmgebung } from "../modules/zahlungen/test-vorab.ts";
import { zahlungUndBeleg } from "../modules/zahlungen/test-zahlung-und-beleg.ts";
import { leeren, testDatabaseUrl } from "../test-db.ts";

/* Ein Beleg, der schon bezahlt ist, und die Rückfrage zur abgegebenen Voranmeldung (#4413). Alle Daten sind erfunden. */

vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {}, readMiddleware: {} }));

const rufe = (fn: unknown, data: object, voranmeldungen?: string[]) =>
  (fn as (args: object) => Promise<unknown>)({ data: { ...data, voranmeldungen }, context: { user: { id: actor } } });
const FRAGE = { status: "voranmeldung", betroffen: [{ year: 2026, month: 9, umsatzsteuer: 0, vorsteuer: 1_900 }] };

describe.skipIf(!testDatabaseUrl)("Bezahlter Beleg in einem abgegebenen Zeitraum (Postgres)", { timeout: 180_000 }, () => {
  const u = vorabUmgebung(mitKontierung);
  const { beleg, alsKategorie, einmalGezahlt, antworte } = zahlungUndBeleg(u);
  const status = async (id: string) => (await u.sql`select status from documents where id = ${id}`)[0]!.status;
  const version = async (id: string) => u.m.documents.belegVersion((await u.m.documents.getDocument(id))!.document);

  beforeEach(async () => {
    await leeren(u.sql)`truncate vat_returns cascade`;
    await u.sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 9, 'sent', 'manuell', now(), now())`;
  });

  it("vor dem Buchen bezahlt: Erst nach „Trotzdem buchen“ ist der Beleg gebucht und seine Zahlung zugeordnet", async () => {
    const { bookDocumentFn } = await import("./documents.ts");
    const id = await beleg();
    const umsatz = await u.abbuchung(null, { zweck: "Danke" });
    await antworte(umsatz, [id], true);
    const data = { id, version: await version(id) };
    expect(await rufe(bookDocumentFn, data)).toEqual(FRAGE);
    expect(await status(id)).toBe("neu");
    expect(await u.sql`select id from allocations`).toHaveLength(0);
    expect(await rufe(bookDocumentFn, data, ["2026-09"])).toEqual({ ok: true });
    await einmalGezahlt(id);
  });

  it("schon als Kategorie gebucht: Umhängen beim Buchen fragt, und bis dahin bleibt die Zahlung, wo sie ist", async () => {
    const { bucheMitUmhaengenFn } = await import("./bank-abgleich.ts");
    const umsatz = await u.abbuchung(null);
    await alsKategorie(umsatz);
    const id = await beleg();
    const data = { id, transactionId: umsatz, version: await version(id) };
    expect(await rufe(bucheMitUmhaengenFn, data)).toEqual(FRAGE);
    expect(await status(id)).toBe("neu");
    expect(await u.sql`select category from allocations where transaction_id = ${umsatz}`).toEqual([{ category: "buero" }]);
    expect(await rufe(bucheMitUmhaengenFn, data, ["2026-09"])).toEqual({ ok: true });
    await einmalGezahlt(id);
  });
});
