import { describe, expect, it } from "vitest";
import { zeilenFuersJournal } from "../kontenaenderungen.ts";
import { ACCOUNTS } from "../posting.ts";
import { SKONTO_KLEINUNTERNEHMER } from "./minderung-kleinunternehmer.ts";

describe("Skonto als Kleinunternehmer", () => {
  const konten = (jahr: number, account: string, taxCode: string, ursprungsjahr: number | null = null) =>
    zeilenFuersJournal("SKR03", { jahr, herkunft: "write_off", ursprungsjahr, zeilen: [{ account, taxCode }] })[0]!.account;

  it("bucht ab 2026 auf das neue Konto, davor auf Gewährte Skonti", () => {
    expect([konten(2025, "8707", "KU"), konten(2026, "8707", "KU")]).toEqual(["8730", "8707"]);
    expect(konten(2026, "8730", "USt19")).toBe("8730");
  });

  it("nimmt ein Skonto von 2025 im Jahr 2026 auf dem neuen Konto zurück, im selben Jahr auf dem alten", () => {
    expect([konten(2026, "8730", "KU", 2025), konten(2025, "8730", "KU", 2025)]).toEqual(["8707", "8730"]);
  });

  it.each(["SKR03", "SKR04"] as const)("nennt in %s dasselbe frühere Konto wie der Kontenplan", (kr) => {
    expect(SKONTO_KLEINUNTERNEHMER[kr]).toEqual(expect.objectContaining({ davor: ACCOUNTS[kr].skontiGewaehrt }));
  });
});
