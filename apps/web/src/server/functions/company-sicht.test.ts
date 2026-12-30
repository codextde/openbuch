import { expect, it, vi } from "vitest";
import { sichtVon, mitSicht } from "../rechte/sicht.ts";

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
const firma = { name: "Testfirma", iban: "DE02120300000000202051", taxpayer: { a: { idnr: "86095742719" } }, calendarTokenHash: "abc" };
vi.mock("../modules/stammdaten/index.ts", async (original) => ({
  ...(await original<typeof import("../modules/stammdaten/index.ts")>()),
  loadCompany: async () => firma,
  missingCompanyFields: () => [],
  missingAnnualFields: () => [],
  taxNumberIssue: () => null,
  letterIssues: () => [],
  regelbesteuerungAngaben: async () => null,
}));
vi.mock("../modules/auswertungen/index.ts", () => ({ settingsLocks: async () => ({}), saveCompany: vi.fn() }));
const { getCompany } = await import("./company.ts");

const laden = (konto: "inhaber" | "mitarbeiter") =>
  mitSicht(sichtVon({ role: "inhaber", konto, rechte: { einstellungen: "bearbeiten" } }), () =>
    (getCompany as unknown as () => Promise<{ company: Record<string, unknown> }>)(),
  );

it("Firmendaten: Steuer-ID nur für Inhaber, den Hash des Kalender-Abos bekommt niemand", async () => {
  const mitarbeiter = (await laden("mitarbeiter")).company;
  expect(mitarbeiter).toMatchObject({ name: "Testfirma", iban: firma.iban, taxpayer: {} });
  const inhaber = (await laden("inhaber")).company;
  expect(inhaber.taxpayer).toEqual(firma.taxpayer);
  for (const company of [mitarbeiter, inhaber]) expect(company.calendarTokenHash).toBeNull();
});
