import { MAHNPLAN_AUS, type Mahnplan } from "@haben/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://x:x@127.0.0.1:1/x",
    BETTER_AUTH_SECRET: "x".repeat(40),
    BETTER_AUTH_URL: "http://localhost:4200",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
});

const speichern = vi.hoisted(() => vi.fn(async () => undefined));
const vorschau = vi.hoisted(() => vi.fn(async () => ({ mails: 3 })));

vi.mock("@tanstack/react-start", async (o) => ({
  ...(await o<object>()),
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../modules/stammdaten/index.ts", async (o) => ({ ...(await o<object>()), speichereFirmenMahnplan: speichern }));
vi.mock("../modules/rechnungen/index.ts", async (o) => ({ ...(await o<object>()), mahnlaufVorschau: vorschau }));

const plan = (modus: Mahnplan["stufen"]["1"]["modus"]): Mahnplan => ({
  ...MAHNPLAN_AUS,
  stufen: { ...MAHNPLAN_AUS.stufen, "2": { ...MAHNPLAN_AUS.stufen["2"], modus } },
});
const mitarbeiter = (rechte: Record<string, string>) => ({ id: "u", role: "inhaber", konto: "mitarbeiter", rechte });

/** Automatische Stufen schicken ohne weitere Freigabe Mahnungen an Kunden: Das Recht an den Einstellungen allein genügt dafür nicht */
describe("Mahnplan der Firma mit automatischem Versand", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["Einstellungen ohne Festschreiben", mitarbeiter({ einstellungen: "bearbeiten", verkauf: "bearbeiten" }), false],
    ["Einstellungen und Festschreiben", mitarbeiter({ einstellungen: "bearbeiten", verkauf: "bearbeiten", festschreiben: "bearbeiten" }), true],
    ["Inhaber", { id: "u", role: "inhaber", konto: "inhaber", rechte: {} }, true],
  ])(
    "%s",
    async (_, user, darf) => {
      const { getMahnlaufVorschau, saveMahnplan } = (await import("./openbuch-mahnlauf.ts")) as unknown as Record<string, (a: unknown) => Promise<unknown>>;
      const context = { user };
      await saveMahnplan!({ data: plan("vorbereiten"), context });
      expect(speichern).toHaveBeenCalledTimes(1);

      const automatisch = [
        async () => saveMahnplan!({ data: plan("automatisch"), context }),
        async () => getMahnlaufVorschau!({ data: { plan: plan("automatisch"), kontaktId: null }, context }),
      ];
      for (const aufruf of automatisch) await (darf ? expect(aufruf()).resolves.not.toThrow() : expect(aufruf()).rejects.toThrow(/Recht/));
      expect(speichern).toHaveBeenCalledTimes(darf ? 2 : 1);
      expect(vorschau).toHaveBeenCalledTimes(darf ? 1 : 0);
    },
    60_000,
  );
});
