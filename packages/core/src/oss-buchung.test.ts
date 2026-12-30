import { describe, expect, it } from "vitest";
import { euerZuordnung, istEuerSteueranteil } from "./journal-euer.ts";
import { kennzahlenAusJournal } from "./journal-kennzahlen.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { type Kontenrahmen, invoicePosting, invoiceWriteOffPosting } from "./posting.ts";
import { steuerKontierung, steuerzahlungPosting } from "./steuerzahlung.ts";
import { WIRTSCHAFTSJAHR_KALENDERJAHR } from "./wirtschaftsjahr.ts";

const frankreich: InvoiceTotals = { net: 10_000, tax: 2_000, gross: 12_000, taxes: [{ rate: 2000, base: 10_000, tax: 2_000 }] };
const konten = (zeilen: readonly { account: string; debit: number; credit: number; taxCode: string | null }[]) =>
  zeilen.map((z) => [z.account, z.debit - z.credit, z.taxCode]);

const FAELLE: [Kontenrahmen, "oss_ware" | "oss_digital" | "oss_dienst", string, string, string][] = [
  ["SKR03", "oss_ware", "1400", "8320", "1767"],
  ["SKR03", "oss_digital", "1400", "8331", "1728"],
  ["SKR03", "oss_dienst", "1400", "8339", "1768"],
  ["SKR04", "oss_ware", "1200", "4320", "3817"],
  ["SKR04", "oss_digital", "1200", "4331", "3798"],
  ["SKR04", "oss_dienst", "1200", "4339", "3818"],
];

describe("Buchung mit Steuer des Ziellands", () => {
  it.each(FAELLE)("%s %s: Erlös und Steuer auf eigenen Konten, auch bei Ist sofort geschuldet", (kr, behandlung, forderungen, erloes, steuer) => {
    for (const versteuerung of ["soll", "ist"] as const) {
      expect(konten(invoicePosting(frankreich, kr, versteuerung, behandlung))).toEqual([
        [forderungen, 12_000, null],
        [erloes, -10_000, "OSS"],
        [steuer, -2_000, "OSS"],
      ]);
      const skonto = konten(invoiceWriteOffPosting("skonto", frankreich, 1_200, kr, versteuerung, behandlung));
      expect(skonto).toContainEqual([steuer, 200, "OSS"]);
      expect(skonto).toContainEqual([forderungen, -1_200, null]);
    }
  });

  it.each(["SKR03", "SKR04"] as const)("%s: In der Voranmeldung steht nur das Netto in Kz 45, gemindert um Skonto und Ausfall", (kr) => {
    const rechnung = invoicePosting(frankreich, kr, "soll", "oss_ware");
    const ausfall = invoiceWriteOffPosting("forderungsausfall", frankreich, 1_200, kr, "soll", "oss_ware");
    const ohneNull = (zeilen: typeof rechnung) =>
      Object.fromEntries(Object.entries(kennzahlenAusJournal(kr, "soll", [zeilen])).filter(([, wert]) => wert !== 0));
    expect(ohneNull(rechnung)).toEqual({ kz45: 10_000 });
    expect(ohneNull([...rechnung, ...ausfall])).toEqual({ kz45: 9_000 });
  });

  it.each([
    ["SKR03", "8320", "1767", "1729"],
    ["SKR04", "4320", "3817", "3799"],
  ] as const)("%s: EÜR zählt die Einnahme brutto als nicht steuerbar, die Zahlung an das BZSt als Ausgabe", (kr, erloes, steuer, zahlung) => {
    expect(euerZuordnung(kr, erloes)).toBe("einnahmenSteuerfrei");
    expect(euerZuordnung(kr, steuer, "sonst", false, "OSS")).toBe("einnahmenSteuerfrei");
    expect(istEuerSteueranteil(kr, { account: steuer, taxCode: "OSS" }, "sonst")).toBe(true);
    expect(euerZuordnung(kr, zahlung, "ossZahlung")).toBe("sonstigeAusgaben");
    expect(euerZuordnung(kr, zahlung)).toBeNull();
  });
});

describe("Zahlung an das BZSt", () => {
  const kontierung = (posten: "steuer" | "saeumnis", kr: Kontenrahmen = "SKR03") =>
    steuerKontierung({ art: "oss", jahr: 2026, posten }, -150_00, "2026-10-28", kr, "gmbh", false, WIRTSCHAFTSJAHR_KALENDERJAHR);

  it("Bucht auf das Konto für Steuerzahlungen in andere EU-Länder, auch im laufenden Jahr", () => {
    const k = kontierung("steuer");
    expect(k).toEqual({ ok: true, konto: "1729", rueckstellung: null });
    expect(kontierung("steuer", "SKR04")).toMatchObject({ konto: "3799" });
    if (k.ok)
      expect(konten(steuerzahlungPosting(k, -150_00, 0, "SKR03"))).toEqual([
        ["1200", -150_00, null],
        ["1729", 150_00, null],
      ]);
  });

  it("Zuschläge des anderen Landes sind keine Steuerzahlung", () => expect(kontierung("saeumnis")).toMatchObject({ ok: false }));
});
