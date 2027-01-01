import { beforeEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { firma, rechnung, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { automatischZuordnen } from "./auto-zuordnung.ts";

const { postenLaden } = vi.hoisted(() => ({ postenLaden: vi.fn() }));
vi.mock("./offene-posten.ts", async (original) => {
  const echt = await original<typeof import("./offene-posten.ts")>();
  const openItems: typeof echt.openItems = (...angaben) => {
    postenLaden();
    return echt.openItems(...angaben);
  };
  return { ...echt, openItems };
});

describe.skipIf(!testDatabaseUrl)("viele Zahlungseingänge auf einmal (Postgres)", { timeout: 120_000 }, () => {
  const u = umgebung();
  beforeEach(async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await u.sql`update bank_accounts set auto_allocation_enabled = true`;
    postenLaden.mockClear();
  });

  it("lädt die offenen Posten je Bündel statt je Eingang; die zweite Zahlung einer Rechnung bleibt offen", async () => {
    const rechnungen: { number: string; brutto: number }[] = [];
    for (const i of Array.from({ length: 25 }, (_, n) => n)) {
      const r = await rechnung(u, [{ netto: 10_000 + 100 * i, satz: 1900 }]);
      rechnungen.push({ number: r.number!, brutto: 11_900 + 119 * i });
    }
    for (const { number, brutto } of rechnungen) await umsatzMit(u, { betrag: brutto, zweck: `Rechnung ${number}` });
    const doppelt = await umsatzMit(u, { betrag: rechnungen[0]!.brutto, zweck: `Rechnung ${rechnungen[0]!.number}`, datum: "2026-10-05" });
    expect(await automatischZuordnen()).toEqual({ gebucht: 25, fehler: [] });
    expect(postenLaden.mock.calls.length).toBeLessThanOrEqual(6);
    const offen = await u.sql`select id from bank_transactions t where not exists (select 1 from allocations a where a.transaction_id = t.id)`;
    expect(offen).toEqual([{ id: doppelt }]);
  });
});
