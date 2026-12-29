import { describe, expect, it } from "vitest";
import type { EbTransaction } from "./client.ts";
import { enableBankingKarte, enableBankingKartenumsatz, enableBankingKontostand } from "./karte.ts";

const saldo = (balance_type: string, amount: string, reference_date?: string) => ({
  balance_type,
  balance_amount: { currency: "EUR", amount },
  reference_date,
});

describe("Enable Banking: Kreditkarte und verfügbarer Betrag", () => {
  it("erkennt eine Karte an ihrer gekürzten Nummer, ein Konto mit IBAN nie", () => {
    const karte = { uid: "u1", account_id: { iban: null, other: { identification: "499812******1234", scheme_name: "CPAN" } } };
    expect(enableBankingKarte(karte)).toBe("KARTE1234");
    expect(enableBankingKarte({ ...karte, account_id: { iban: "DE02120300000000202051" } })).toBeNull();
    // Ein Depot ohne IBAN ist keine Karte
    expect(enableBankingKarte({ uid: "u2", account_id: { other: { identification: "0012345678", scheme_name: "BBAN" } } })).toBeNull();
  });

  it("nennt Kauftag und Betrag in Fremdwährung im Verwendungszweck", () => {
    const umsatz: EbTransaction = {
      transaction_amount: { currency: "EUR", amount: "92.40" },
      credit_debit_indicator: "DBIT",
      booking_date: "2026-10-06",
      transaction_date: "2026-10-03",
      remittance_information: ["GITHUB"],
      exchange_rate: { instructed_amount: { currency: "USD", amount: "100.00" } },
    };
    expect(enableBankingKartenumsatz(umsatz).remittance_information).toEqual(["GITHUB", "Kauf am 03.10.2026 · USD 100,00"]);
    const ohne = { ...umsatz, transaction_date: umsatz.booking_date, exchange_rate: null };
    expect(enableBankingKartenumsatz(ohne)).toBe(ohne);
  });

  it("liest den verfügbaren Betrag neben dem gebuchten", () => {
    expect(enableBankingKontostand([saldo("CLBD", "100.00"), saldo("ITAV", "1080.50", "2026-10-05")], "2026-10-06")).toEqual({
      gebucht: 10_000,
      vorgemerkt: null,
      kreditlinie: null,
      verfuegbar: 108_050,
      tag: "2026-10-05",
    });
    expect(enableBankingKontostand([saldo("CLBD", "100.00")], "2026-10-06")).toBeNull();
  });
});
