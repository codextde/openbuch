import { beforeEach, describe, expect, it, vi } from "vitest";

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeaders: () => new Headers() }));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../auth.ts", () => ({ auth: vi.fn() }));
const createLink = vi.fn(async () => ({ url: "" }));
vi.mock("../modules/kundenlinks/index.ts", async () => ({ createLink, portalSettingsSchema: (await import("zod")).z.any() }));
vi.mock("../modules/kundenportal/index.ts", async () => {
  const { z } = await import("zod");
  return { rechtstextSchema: z.object({ kind: z.any() }), vorOrtSchema: z.object({ auswahl: z.any() }) };
});
const { createKundenlink } = await import("./kundenportal.ts");

const anlegen = (kind: string, rechte: Record<string, string>) =>
  Promise.resolve().then(() =>
    (createKundenlink as unknown as (a: unknown) => unknown)({
      data: { kind, id: "x" },
      context: { user: { id: "u", role: "inhaber", konto: "mitarbeiter", rechte } },
    }),
  );

describe("Kundenlink anlegen mit einzelnen Rechten", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["rechnung", "mahnung"])("%s verlangt „Rechnungen abschließen“", async (kind) => {
    await expect(anlegen(kind, { verkauf: "bearbeiten" })).rejects.toThrow("fehlt deinem Zugang das Recht");
    expect(createLink).not.toHaveBeenCalled();
    await anlegen(kind, { verkauf: "bearbeiten", festschreiben: "bearbeiten" });
    expect(createLink).toHaveBeenCalledOnce();
  });

  it.each(["angebot", "auftragsbestaetigung", "lieferschein"])("%s geht mit dem Recht auf den Verkauf", async (kind) => {
    await anlegen(kind, { verkauf: "bearbeiten" });
    expect(createLink).toHaveBeenCalledWith("u", { kind, id: "x" });
  });
});
