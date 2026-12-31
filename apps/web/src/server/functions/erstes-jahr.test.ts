import { beforeEach, describe, expect, it, vi } from "vitest";

const stand = vi.hoisted(() => ({ heute: "2026-12-31", beginn: null as string | null, einstellung: { beginnMonat: 1, gruendung: null as string | null } }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ middleware: () => ({ handler: (handler: unknown) => handler }) }),
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../today.ts", () => ({ today: () => stand.heute }));
vi.mock("../modules/buchhaltung/index.ts", () => ({ beginnDerBuecher: async () => ({ date: stand.beginn, eroeffnung: false }) }));
vi.mock("../modules/stammdaten/index.ts", () => ({ loadCompany: async () => ({}), wirtschaftsjahrEinstellung: () => stand.einstellung }));

const { getAbschlussjahr, getErklaerungsjahr } = await import("./erstes-jahr.ts");

describe("Jahr, das Jahreserklärung und Jahresabschluss ohne Angabe öffnen", () => {
  beforeEach(() => Object.assign(stand, { heute: "2026-12-31", beginn: null, einstellung: { beginnMonat: 1, gruendung: null } }));

  it("ist das Vorjahr, auch ohne Buchung und wenn die Bücher davor beginnen", async () => {
    expect(await getErklaerungsjahr()).toBe(2025);
    stand.beginn = "2025-11-03";
    expect(await getErklaerungsjahr()).toBe(2025);
    expect(await getAbschlussjahr()).toBe(2025);
  });

  it("ist das laufende, wenn die Bücher erst darin beginnen; im Januar danach wieder das Vorjahr", async () => {
    stand.beginn = "2026-12-01";
    expect(await getErklaerungsjahr()).toBe(2026);
    expect(await getAbschlussjahr()).toBe(2026);
    stand.heute = "2027-01-02";
    expect(await getErklaerungsjahr()).toBe(2026);
  });

  it("rechnet im abweichenden Wirtschaftsjahr und nimmt eine Buchung vor der Gründung zum ersten Jahr", async () => {
    Object.assign(stand, { heute: "2026-08-15", beginn: "2026-07-02", einstellung: { beginnMonat: 7, gruendung: null } });
    const jahr = await getAbschlussjahr();
    stand.beginn = "2026-06-30";
    expect(await getAbschlussjahr()).toBe(jahr - 1);
    Object.assign(stand, { beginn: "2026-06-30", einstellung: { beginnMonat: 7, gruendung: "2026-07-10" } });
    expect(await getAbschlussjahr()).toBe(jahr);
  });
});
