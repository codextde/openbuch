import { describe, expect, it, vi } from "vitest";

vi.mock("../../routes/_app/-bank-konto-neu.tsx", () => ({ NeuesKontoForm: () => null }));
const { naechsterSchritt } = await import("./BankLeer.tsx");

const punkt = (key: string) => ({ key, label: key, onSelect: () => undefined });

describe("Konto ohne Umsatz: nächster Schritt", () => {
  it("verspricht einen Abruf nur, wenn es einen gibt", () => {
    for (const key of ["abrufen", "amazon", "zugang"]) expect(naechsterSchritt([punkt(key), punkt("verbindungen")]).text).toMatch(/^Mit dem nächsten Abruf/);
    for (const punkte of [
      ["einrichten", "auszuege", "verbindungen"],
      ["verbindungen", "regeln"],
      ["von-hand", "auszuege", "name", "verbindungen"],
    ]) {
      const { text, knopf } = naechsterSchritt(punkte.map(punkt));
      expect(text).toContain("Richte den Abruf ein");
      expect(knopf?.key).toBe(punkte.includes("einrichten") ? "einrichten" : "verbindungen");
    }
  });

  it("nennt die Datei, wenn das Konto Dateien annimmt", () => {
    expect(naechsterSchritt([punkt("datei"), punkt("verbindungen")])).toMatchObject({ text: expect.stringContaining("CAMT"), knopf: { key: "datei" } });
  });
});
