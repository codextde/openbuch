import { beforeEach, describe, expect, it, vi } from "vitest";

const LEER = {
  heute: "2026-12-31",
  beginn: null as string | null,
  eroeffnung: false,
  company: { foundedOn: null as string | null, ersteJahreserklaerung: null as number | null, ersteVoranmeldung: null as string | null, beginnMonat: 1 },
};
const stand = vi.hoisted(() => ({}) as typeof LEER);
const offen = vi.hoisted(() => vi.fn(async (_heute: string, ab: unknown) => ab));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ middleware: () => ({ handler: (handler: unknown) => handler }) }),
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../today.ts", () => ({ today: () => stand.heute }));
vi.mock("../modules/buchhaltung/index.ts", () => ({ beginnDerBuecher: async () => ({ date: stand.beginn, eroeffnung: stand.eroeffnung }) }));
vi.mock("../modules/stammdaten/index.ts", () => ({
  loadCompany: async () => stand.company,
  wirtschaftsjahrEinstellung: ({ beginnMonat }: { beginnMonat: number }) => ({ beginnMonat }),
}));
vi.mock("../modules/finanzamt/index.ts", () => ({ meldetSteuerberatung: async () => false }));
vi.mock("../modules/umsatzsteuer/index.ts", () => ({ aeltesterOffenerZeitraum: offen }));
vi.mock("../modules/zahlungen/index.ts", () => ({}));

const { getAbschlussjahr, getErklaerungsjahr } = await import("./erstes-jahr.ts");
const { letzterMitBuchungen, offenerZeitraum } = await import("./vat-zusatz.ts");

const setze = ({ company = {}, ...rest }: Partial<Omit<typeof LEER, "company">> & { company?: Partial<(typeof LEER)["company"]> }) =>
  Object.assign(stand, LEER, rest, { company: { ...LEER.company, ...company } });

beforeEach(() => void setze({}));

describe("Jahr, das Jahreserklärung und Jahresabschluss ohne Angabe öffnen", () => {
  it("ist das Vorjahr, auch ohne Buchung und wenn die Bücher davor beginnen", async () => {
    expect(await getErklaerungsjahr()).toBe(2025);
    setze({ beginn: "2025-11-03" });
    expect(await getErklaerungsjahr()).toBe(2025);
    expect(await getAbschlussjahr()).toBe(2025);
  });

  it("ist das laufende, wenn die Bücher erst darin beginnen; im Januar danach wieder das Vorjahr", async () => {
    setze({ beginn: "2026-12-01" });
    expect(await getErklaerungsjahr()).toBe(2026);
    expect(await getAbschlussjahr()).toBe(2026);
    setze({ beginn: "2026-12-01", heute: "2027-01-02" });
    expect(await getErklaerungsjahr()).toBe(2026);
  });

  it("überspringt weder das Gründungsjahr ohne Buchung noch die erste Jahreserklärung aus den Firmendaten", async () => {
    for (const company of [{ foundedOn: "2026-11-15" }, { ersteJahreserklaerung: 2026 }]) {
      setze({ heute: "2027-01-01", beginn: "2027-01-01", company });
      expect(await getErklaerungsjahr()).toBe(2026);
      expect(await getAbschlussjahr()).toBe(2026);
    }
    setze({ heute: "2027-01-01", company: { foundedOn: "2027-01-01" } });
    expect(await getErklaerungsjahr()).toBe(2027);
  });

  it("rechnet im abweichenden Wirtschaftsjahr", async () => {
    setze({ heute: "2026-08-15", beginn: "2026-07-02", company: { beginnMonat: 7 } });
    const jahr = await getAbschlussjahr();
    setze({ heute: "2026-08-15", beginn: "2026-06-30", company: { beginnMonat: 7 } });
    expect(await getAbschlussjahr()).toBe(jahr - 1);
  });
});

describe("Voranmeldung, die ohne Angabe öffnet", () => {
  const monatlich = [{ year: 2026, fromMonth: 1, frequency: "monatlich" as const }];
  const dezember = { year: 2026, month: 12 };
  const januar = { year: 2027, month: 1 };
  const oeffnet = () => letzterMitBuchungen(monatlich, dezember, januar);

  it("ist die laufende nur, wenn vorher nichts zu melden war", async () => {
    setze({ heute: "2027-01-01", beginn: "2027-01-01" });
    expect(await oeffnet()).toEqual(januar);
    setze({ heute: "2027-01-01", beginn: "2027-01-01", company: { foundedOn: "2026-11-15" } });
    expect(await oeffnet()).toEqual(dezember);
    setze({ heute: "2027-01-01", beginn: "2026-12-10", company: { ersteVoranmeldung: "2027-01" } });
    expect(await oeffnet()).toEqual(januar);
  });

  it("beginnt bei einer neuen Firma mit dem Gründungsmonat, auch mit null Euro", async () => {
    setze({ heute: "2027-01-01", beginn: "2027-01-01", company: { foundedOn: "2026-11-15" } });
    expect(await offenerZeitraum("2027-01-01")).toEqual({ year: 2026, month: 11 });
    // Keine neue Firma: schon andere Bücher, eine eigene Angabe oder längst gegründet
    for (const weiteres of [
      { eroeffnung: true },
      { company: { foundedOn: "2026-11-15", ersteVoranmeldung: "2027-01" } },
      { company: { foundedOn: "2015-03-01" } },
    ]) {
      setze({ heute: "2027-01-01", beginn: "2027-01-01", company: { foundedOn: "2026-11-15" }, ...weiteres });
      expect(await offenerZeitraum("2027-01-01")).toBeNull();
    }
  });
});
