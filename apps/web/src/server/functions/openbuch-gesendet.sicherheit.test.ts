import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://x:x@127.0.0.1:1/x",
    BETTER_AUTH_SECRET: "x".repeat(40),
    BETTER_AUTH_URL: "http://localhost:4200",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  });
});

const konto = vi.hoisted(() => ({ user: { id: "u", role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "bearbeiten" } } as Record<string, unknown> }));
const laden = vi.hoisted(() => vi.fn(async () => Buffer.from("%PDF-1.7 geheim")));
const datei = (herkunft: string) => ({ filename: "Vertrag.pdf", mimeType: "application/pdf", herkunft, laden });
const loadGesendeteDatei = vi.hoisted(() => vi.fn());
const mail = {
  angebot: true,
  dateien: [
    { position: 1, filename: "Rechnung.pdf", herkunft: "beleg" },
    { position: 2, filename: "Vertrag.pdf", herkunft: "unterlage" },
  ],
};

vi.mock("@tanstack/react-start", async (o) => ({
  ...(await o<object>()),
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("@tanstack/react-router", async (o) => ({ ...(await o<object>()), createFileRoute: () => (options: unknown) => ({ options }) }));
vi.mock("../rollen.ts", async (o) => ({ ...(await o<object>()), requireUser: async () => konto.user }));
vi.mock("../modules/mail/index.ts", async (o) => ({ ...(await o<object>()), gesendeteMail: async () => mail, loadGesendeteDatei }));

const params = { id: "123e4567-e89b-42d3-a456-426614174000", position: "2" };
const abruf = async () => {
  const { Route } = await import("../../routes/api/gesendet/$id.$position.ts");
  const { GET } = (Route as unknown as { options: { server: { handlers: { GET: (a: unknown) => Promise<Response> } } } }).options.server.handlers;
  return GET({ request: new Request("http://x/"), params });
};
const anzeige = async () => {
  const { getGesendeteMail } = await import("./openbuch-mail.ts");
  return (getGesendeteMail as unknown as (a: unknown) => Promise<{ dateien: { filename: string }[]; verborgen: number }>)({
    data: { id: params.id },
    context: { user: konto.user },
  });
};

/** Mit der E-Mail ging eine Unterlage vom Kontakt hinaus: Sehen darf sie nur, wer auch die Unterlagen am Kontakt sehen darf */
describe("Anhänge gesendeter E-Mails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadGesendeteDatei.mockResolvedValue(datei("unterlage"));
  });

  it.each([
    ["Mitarbeiter ohne Kontakte", { role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "bearbeiten" } }, 404],
    ["Vertrieb", { role: "vertrieb", konto: "vertrieb", rechte: {} }, 404],
    ["Mitarbeiter mit Kontakten", { role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "lesen", kontakte: "lesen" } }, 200],
    ["Inhaber", { role: "inhaber", konto: "inhaber", rechte: {} }, 200],
  ])(
    "%s: Unterlage am Kontakt",
    async (_, user, status) => {
      konto.user = { id: "u", ...user };
      expect((await abruf()).status).toBe(status);
      expect(laden).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
      expect(await anzeige()).toMatchObject(status === 200 ? { verborgen: 0 } : { verborgen: 1, dateien: [{ filename: "Rechnung.pdf" }] });
    },
    60_000,
  );

  it("der Beleg selbst bleibt mit dem Recht am Verkauf lesbar", async () => {
    konto.user = { id: "u", role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "lesen" } };
    loadGesendeteDatei.mockResolvedValue(datei("beleg"));
    expect((await abruf()).status).toBe(200);
  }, 60_000);
});
