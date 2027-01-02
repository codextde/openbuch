import { beforeEach, describe, expect, it, vi } from "vitest";

/* Senden und Planen fragen für die Dateien nach dem Recht an Kontakten und geben nur weiter, was geplante-dateien.ts zulässt */

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {}, verkaufMiddleware: {} }));
const geprueft = { to: "a@example.org", dateien: [{ art: "datei", id: "geprueft" }] };
const rechnungen = vi.hoisted(() => ({
  dateienAusFormular: vi.fn(),
  sendQuoteMail: vi.fn(async () => ({ ok: true })),
  planMail: vi.fn(async () => undefined),
}));
vi.mock("../modules/rechnungen/index.ts", async () => {
  const { z } = await import("zod");
  return {
    ...rechnungen,
    bestaetigungMailSchema: z.any(),
    invoiceMailSchema: z.any(),
    manualDispatchSchema: z.any(),
    outgoingMailSchema: z.any(),
    uebersichtMailSchema: z.any(),
  };
});
const { sendDocumentMail, planDocumentMail } = await import("./invoice-mail.ts");

const als = (user: Record<string, unknown>, fn: unknown, data: object) =>
  Promise.resolve().then(() => (fn as (a: unknown) => unknown)({ data, context: { user: { id: "u", ...user } } }));
const formular = { kind: "angebot", id: "a-1", mail: { dateien: [{ art: "unterlage", id: "vertrag" }] }, seen: null };

describe("Dateien im Versandformular", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rechnungen.dateienAusFormular.mockImplementation(async (eingabe: object) => ({ ...eingabe, mail: geprueft }));
  });

  it.each([
    ["Inhaber", { role: "inhaber" }, true],
    ["Mitarbeiter mit Kontakten", { role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "bearbeiten", kontakte: "lesen" } }, true],
    ["Mitarbeiter ohne Kontakte", { role: "inhaber", konto: "mitarbeiter", rechte: { verkauf: "bearbeiten" } }, false],
    ["Vertrieb", { role: "vertrieb" }, false],
  ])("%s", async (_name, user, sieht) => {
    await als(user, sendDocumentMail, formular);
    expect(rechnungen.dateienAusFormular).toHaveBeenLastCalledWith(formular, sieht);
    expect(rechnungen.sendQuoteMail).toHaveBeenCalledWith("u", "a-1", geprueft, null);
    const termin = { date: "2026-09-11", hour: 9 };
    await als(user, planDocumentMail, { ...formular, ...termin });
    expect(rechnungen.dateienAusFormular).toHaveBeenLastCalledWith({ ...formular, ...termin }, sieht);
    expect(rechnungen.planMail).toHaveBeenCalledWith("u", { kind: "angebot", id: "a-1" }, geprueft, { seen: null, ...termin });
  });

  it("sendet nichts, wenn die Prüfung ablehnt", async () => {
    rechnungen.dateienAusFormular.mockRejectedValue(new Error("fehlt deinem Zugang das Recht"));
    await expect(als({ role: "vertrieb" }, sendDocumentMail, formular)).rejects.toThrow("fehlt deinem Zugang");
    await expect(als({ role: "vertrieb" }, planDocumentMail, formular)).rejects.toThrow("fehlt deinem Zugang");
    expect(rechnungen.sendQuoteMail).not.toHaveBeenCalled();
    expect(rechnungen.planMail).not.toHaveBeenCalled();
  });
});
