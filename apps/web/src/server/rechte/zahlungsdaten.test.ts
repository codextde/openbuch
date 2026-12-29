import { describe, expect, it, vi } from "vitest";

const firma = { bank: "DKB", iban: "DE02120300000000202051", bic: "BYLADEM1001", kontoinhaber: "", glaeubigerId: "", zahlungslink: "" };
vi.mock("../modules/stammdaten/index.ts", () => ({ loadCompany: async () => firma }));
const { zahlungsdatenNurVomInhaber } = await import("./zahlungsdaten.ts");

const mitarbeiter = { konto: "mitarbeiter", rechte: { einstellungen: "bearbeiten" } } as const;

describe("Zahlungsdaten der Firma", () => {
  it("speichern die übrigen Firmendaten auch Mitarbeiter mit dem Recht „Einstellungen“", async () => {
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, iban: "DE02 1203 0000 0000 2020 51" })).resolves.toBeUndefined();
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, zahlungslink: undefined })).resolves.toBeUndefined();
  });

  it.each([
    { iban: "DE89370400440532013000" },
    { iban: "" },
    { kontoinhaber: "Jemand Anderes" },
    { glaeubigerId: "DE98ZZZ09999999999" },
    { zahlungslink: "https://paypal.me/jemand" },
  ])("ändert nur ein Inhaber: %o", async (neu) => {
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, ...neu })).rejects.toThrow("ändert nur ein Inhaber");
    await expect(zahlungsdatenNurVomInhaber({ konto: "inhaber" }, { ...firma, ...neu })).resolves.toBeUndefined();
  });
});
