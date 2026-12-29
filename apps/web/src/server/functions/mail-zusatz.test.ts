import { beforeEach, describe, expect, it, vi } from "vitest";

/* Wer Unterlagen des Kontakts und eigene Dateien mit einer E-Mail verschickt: nur der Inhaber, auch wenn „vertrieb“ Angebote versendet */

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ verkaufMiddleware: {} }));
vi.mock("../datei-pruefen.ts", () => ({ pdfOderBildPruefen: vi.fn() }));
vi.mock("../teil-upload.ts", () => ({ fertigerUpload: vi.fn(), uploadsEntfernen: vi.fn() }));
const senden = vi.fn(async () => ({ ok: true }));
vi.mock("./invoice-mail.ts", () => ({ sendDocumentMail: senden, planDocumentMail: senden }));
vi.mock("../modules/mail/index.ts", () => ({ MailError: class extends Error {} }));
vi.mock("../modules/rechnungen/index.ts", () => ({
  geplanteUnterlagenZu: vi.fn(async () => ["geplant"]),
  unterlagenFuerMail: vi.fn(async () => ["vertrag"]),
  mitUnterlagen: (_ziel: unknown, _ids: unknown, _dateien: unknown, lauf: () => unknown) => lauf(),
  planeMitUnterlagen: (_ziel: unknown, _ids: unknown, lauf: () => unknown) => lauf(),
}));
const mail = await import("./mail-zusatz.ts");

const ID = "11111111-1111-4111-8111-111111111111";
const versand = { kind: "angebot", id: ID };
const als = (role: string, fn: unknown, data: unknown) =>
  Promise.resolve().then(() => (fn as (a: unknown) => unknown)({ data, context: { user: { id: "u", role, name: "V" } } }));

describe("Unterlagen und Dateien nur für eine E-Mail", () => {
  beforeEach(() => vi.clearAllMocks());

  it("bekommt „vertrieb“ weder zu sehen noch verschickt", async () => {
    expect(await als("vertrieb", mail.holeMailUnterlagen, versand)).toEqual({ darf: false, unterlagen: [], geplant: [] });
    for (const zusatz of [
      { unterlagen: [ID], dateien: [] },
      { unterlagen: [], dateien: [ID] },
    ])
      await expect(als("vertrieb", mail.sendeMitDateien, { ...zusatz, versand })).rejects.toThrow("versendet der Inhaber");
    await expect(als("vertrieb", mail.planeMitDateien, { unterlagen: [ID], versand })).rejects.toThrow("versendet der Inhaber");
    expect(senden).not.toHaveBeenCalled();
  });

  it("hält das gewöhnliche Angebot von „vertrieb“ nicht auf", async () => {
    await als("vertrieb", mail.sendeMitDateien, { unterlagen: [], dateien: [], versand });
    await als("vertrieb", mail.planeMitDateien, { unterlagen: [], versand });
    expect(senden).toHaveBeenCalledTimes(2);
  });

  it("nimmt sie vom Inhaber an", async () => {
    expect(await als("inhaber", mail.holeMailUnterlagen, versand)).toEqual({ darf: true, unterlagen: ["vertrag"], geplant: ["geplant"] });
    expect(await als("inhaber", mail.sendeMitDateien, { unterlagen: [ID], dateien: [], versand })).toEqual({ ok: true });
  });
});
