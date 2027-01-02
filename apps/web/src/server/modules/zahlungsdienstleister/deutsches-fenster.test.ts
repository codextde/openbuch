import { describe, expect, it } from "vitest";
import { berlinTimestamp } from "../bank/index.ts";
import { adapterFuer } from "./anbieter.ts";

/* Diese Anbieter buchen nach dem deutschen Tag; zwischen Mitternacht und 1 Uhr (im Sommer 2 Uhr) ist er dem in UTC voraus */
describe("Fenster des Abrufs kurz nach Mitternacht", () => {
  it.each(["mollie", "sumup", "gocardless", "klarna", "shopify", "shopware", "woocommerce", "epages", "pleo", "pliant"])(
    "%s endet am deutschen Tag",
    (provider) => {
      const { fenster } = adapterFuer(provider)!;
      for (const [jetzt, tag] of [
        ["2027-01-01T23:26:00Z", "2027-01-02"],
        ["2026-07-01T22:30:00Z", "2026-07-02"],
        ["2026-07-01T21:59:00Z", "2026-07-01"],
      ] as const) {
        const now = new Date(jetzt);
        expect(fenster("2026-06-01", now)).toEqual({ dateFrom: "2026-06-01", dateTo: tag });
        // Ab heute verbunden
        expect(fenster(tag, now)).toEqual({ dateFrom: tag, dateTo: tag });
        expect(berlinTimestamp(now).slice(0, 10)).toBe(tag);
      }
    },
  );
});
