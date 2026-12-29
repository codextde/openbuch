import { describe, expect, it } from "vitest";
import { buildDatevBuchungsstapel, type DatevExportEntry, splitEntry } from "./datev-export.ts";
import { datevZuordnungProblem } from "./datev-zuordnung.ts";

describe("Kontonummern der Kanzlei: was sich zuordnen lässt", () => {
  it.each([
    ["SKR03", "1200", "1210"],
    ["SKR03", "4920", "4925"],
    ["SKR03", "4920", "492500"],
    ["SKR03", "1600", "16050"],
    ["SKR04", "1800", "1810"],
    ["SKR04", "6805", "6806"],
  ] as const)("%s: %s als %s geht", (rahmen, konto, ziel) => {
    expect(datevZuordnungProblem(rahmen, konto, ziel)).toBeNull();
  });

  it.each([
    ["SKR03", "8400", "8500", "8400 ist in DATEV ein Automatikkonto"],
    ["SKR03", "8200", "8400", "8400 ist in DATEV ein Automatikkonto"],
    ["SKR03", "8200", "840000", "840000 ist in DATEV ein Automatikkonto"],
    ["SKR03", "4920", "3400", "3400 ist in DATEV ein Automatikkonto"],
    ["SKR03", "1600", "33000", "33000 ist in DATEV ein Automatikkonto"],
    ["SKR04", "4300", "4500", "4300 ist in DATEV ein Automatikkonto"],
    ["SKR03", "1776", "1799", "1776 ist ein Steuerkonto"],
    ["SKR04", "6805", "1406", "1406 ist ein Steuerkonto"],
    ["SKR03", "8125", "8500", "An 8125 erkennt DATEV"],
    ["SKR03", "8290", "8500", "An 8290 erkennt DATEV"],
    ["SKR04", "4848", "4900", "An 4848 erkennt DATEV"],
    ["SKR03", "4920", "1590", "Auf 1590 rechnet DATEV keine Steuer"],
  ] as const)("%s: %s als %s verlöre oder verdoppelte die Steuer", (rahmen, konto, ziel, grund) => {
    expect(datevZuordnungProblem(rahmen, konto, ziel)).toContain(grund);
  });

  const rechnung = (erloes: string, steuer: string): DatevExportEntry => ({
    ...{ date: "2026-03-31", description: "Rechnung RE-1", voucher: "RE-1", locked: true },
    lines: [
      { account: "1400", debit: 11_900, credit: 0 },
      { account: erloes, debit: 0, credit: 10_000 },
      { account: steuer, debit: 0, credit: 1_900 },
    ],
  });

  it("wählt den Schlüssel nach dem Konto in der Datei", () => {
    const schluessel = (konten?: ReadonlyMap<string, string>) => splitEntry(rechnung("8200", "1776"), "SKR03", konten).map((z) => [z.contraAccount, z.buKey]);
    expect(schluessel()).toEqual([
      ["8200", ""],
      ["1776", ""],
    ]);
    expect(schluessel(new Map([["8200", "8400"]]))[0]).toEqual(["8200", "40"]);
    // Das Personenkonto 84001 ist nicht 8400
    const [zahlung] = splitEntry(
      {
        ...rechnung("8200", "1776"),
        lines: [
          { account: "1200", debit: 100, credit: 0 },
          { account: "84001", debit: 0, credit: 100 },
        ],
      },
      "SKR03",
    );
    expect(zahlung!.buKey).toBe("");
  });

  it("schreibt keinen Stapel mit einer Zuordnung, die die Steuer verändert", () => {
    const kopf = {
      ...{ beraterNr: "29098", mandantNr: "55003", fiscalYearStart: "2026-01-01", dateFrom: "2026-03-01", dateTo: "2026-03-31" },
      ...{ description: "Test", kontenrahmen: "SKR03" as const, createdAt: new Date("2026-04-01T08:00:00Z") },
    };
    const bauen = (konto: string, ziel: string) => () => buildDatevBuchungsstapel({ ...kopf, konten: new Map([[konto, ziel]]) }, [rechnung("8400", "1776")]);
    expect(bauen("8400", "8500")).toThrow("Automatikkonto");
    expect(bauen("1400", "1410")).not.toThrow();
  });
});
