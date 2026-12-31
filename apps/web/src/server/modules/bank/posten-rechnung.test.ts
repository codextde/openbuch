import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, draftInput, firma, umgebung, umsatz } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import { bestand, HEUTE, postenumgebung } from "../posten/test-posten.ts";
import { salden } from "../reisen/test-reise.ts";

describe.skipIf(!testDatabaseUrl)("Kaution aus einer eigenen Rechnung (Postgres)", { timeout: 180_000 }, () => {
  const u = postenumgebung(umgebung());

  /** Miete 100 € zu 19 % und 500 € Kaution */
  async function rechnungMitKaution(): Promise<string> {
    const input = draftInput(u, [{ netto: 100_00, satz: 1900 }], {});
    const kaution = {
      description: "Kaution",
      quantity: 1000,
      unit: "Psch." as const,
      unitPrice: 500_00,
      taxRate: 0 as const,
      kaution: true,
      kost1Id: undefined,
    };
    const draft = await u.invoices.createDraft(actor, { ...input, lines: [...input.lines, kaution] });
    await u.invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    return draft.id;
  }

  it.each([
    ["SKR03", "1732", "2742"],
    ["SKR04", "3550", "4970"],
  ] as const)("%s: nach der Zahlung übernehmen, Schaden einbehalten, Rest zurückzahlen", async (kontenrahmen, konto, schaden) => {
    await firma(u, { kontenrahmen, versteuerung: "ist" });
    const invoiceId = await rechnungMitKaution();
    expect(await u.bank.kautionenAusRechnungen()).toMatchObject([{ invoiceId, kaution: 500_00, bezahlt: false }]);
    await expect(u.bank.kautionUebernehmen(actor, invoiceId)).rejects.toThrow("noch nicht ganz bezahlt");
    const eingang = await umsatz(u, 619_00, "2026-09-10");
    await u.bank.allocate(actor, { transactionId: eingang, amount: 619_00, kind: "invoice", invoiceId });
    const { id } = await u.bank.kautionUebernehmen(actor, invoiceId);
    expect(await u.bank.kautionenAusRechnungen()).toEqual([]);
    await expect(u.bank.kautionUebernehmen(actor, invoiceId)).rejects.toThrow("keine offene Kaution");
    // Gebucht ist die Kaution schon mit der Rechnung, die Übernahme bucht nichts
    expect(await salden(u)).toMatchObject({ [konto]: -500_00 });
    expect(await bestand(u, id)).toBe(500_00);
    await u.p.vorgangBuchen(actor, { postenId: id, vorgang: "einbehalt", datum: "2026-10-01", betrag: 80_00, text: "Kratzer" }, HEUTE);
    const ausgang = await umsatz(u, -420_00, "2026-10-02");
    await u.bank.allocate(actor, { transactionId: ausgang, amount: -420_00, kind: "posten", posten: { postenId: id, teil: "kapital" } });
    expect(await bestand(u, id)).toBe(0);
    const stand = await salden(u);
    expect([stand[konto], stand[schaden]]).toEqual([undefined, -80_00]);
  });
});
