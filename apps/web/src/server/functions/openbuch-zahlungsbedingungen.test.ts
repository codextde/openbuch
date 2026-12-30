import { expect, it, vi } from "vitest";
import { keineFremdeIban, speichereZahlungsbedingung } from "../modules/stammdaten/index.ts";
import { saveZahlungsbedingung } from "./openbuch-zahlungsbedingungen.ts";

// Der Test führt den registrierten Handler aus und ersetzt die HTTP-Laufzeit.
vi.mock("@tanstack/react-start", () => {
  const kette = { middleware: () => kette, validator: () => kette, handler: (handler: unknown) => handler };
  return { createServerFn: () => kette };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../modules/stammdaten/index.ts", () => ({ keineFremdeIban: vi.fn(), speichereZahlungsbedingung: vi.fn(), belegbedingung: vi.fn() }));

it("der Satz einer Zahlungsbedingung steht auf Rechnungen, eine fremde IBAN trägt dort nur ein Inhaber ein", async () => {
  const user = { id: "u", role: "inhaber" as const, konto: "mitarbeiter" as const, rechte: { einstellungen: "bearbeiten" as const } };
  const bedingung = { name: "Sofort", paymentTermDays: 0, skonto: [], textDe: "Zahlbar auf DE02120300000000202051", textEn: "" };
  vi.mocked(keineFremdeIban).mockRejectedValueOnce(new Error("trägt nur ein Inhaber ein"));
  const aufruf = { data: { id: null, bedingung }, context: { user } };
  await expect((async () => saveZahlungsbedingung(aufruf))()).rejects.toThrow("trägt nur ein Inhaber ein");
  expect(keineFremdeIban).toHaveBeenCalledWith(user, bedingung);
  expect(speichereZahlungsbedingung).not.toHaveBeenCalled();
});
