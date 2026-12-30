import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Rechte } from "../../openbuch/rechte/bereiche.ts";
import { userClientError } from "../errors.ts";
import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";

/* Wer Unterlagen des Kontakts und eigene Dateien mit einer E-Mail verschickt; „vertrieb“ versendet nur das Angebot selbst */

// createServerFn liefert hier den Handler selbst
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const kette = { middleware: () => kette, validator: () => kette, handler: (fn: unknown) => fn };
    return kette;
  },
}));
vi.mock("../middleware.ts", () => ({ verkaufMiddleware: {} }));
vi.mock("../datei-pruefen.ts", () => ({ pdfOderBildPruefen: vi.fn(() => ({ filename: "a.pdf", mimeType: "application/pdf" })) }));
vi.mock("../teil-upload.ts", () => ({ fertigerUpload: vi.fn(async () => new File(["x"], "a.pdf")), uploadsEntfernen: vi.fn() }));
const senden = vi.fn(async () => ({ ok: true }));
vi.mock("./invoice-mail.ts", () => ({ sendDocumentMail: senden, planDocumentMail: senden }));
vi.mock("../modules/mail/index.ts", () => ({ MailError: class extends Error {} }));
vi.mock("../modules/rechnungen/index.ts", () => ({
  geplanteUnterlagenZu: vi.fn(async () => ["geplant"]),
  unterlagenFuerMail: vi.fn(async () => ["vertrag"]),
  mitUnterlagen: vi.fn((_ziel: unknown, _ids: unknown, _dateien: unknown, lauf: () => unknown) => lauf()),
  planeMitUnterlagen: vi.fn((_ziel: unknown, _ids: unknown, lauf: () => unknown) => lauf()),
}));
const mail = await import("./mail-zusatz.ts");

const ID = "11111111-1111-4111-8111-111111111111";
const versand = { kind: "angebot", id: ID };
const als = (role: string, fn: unknown, data: unknown, rechte: Rechte = {}) =>
  Promise.resolve().then(() => (fn as (a: unknown) => unknown)({ data, context: { user: { id: "u", role, konto: role, rechte, name: "V" } } }));
const rechnungen = await import("../modules/rechnungen/index.ts");
const planeMit = vi.mocked(rechnungen.planeMitUnterlagen);
const sendeMit = vi.mocked(rechnungen.mitUnterlagen);

describe("Unterlagen und Dateien nur für eine E-Mail", () => {
  beforeEach(() => vi.clearAllMocks());

  it("bekommt „vertrieb“ weder zu sehen noch verschickt", async () => {
    expect(await als("vertrieb", mail.holeMailUnterlagen, versand)).toEqual({ darf: false, unterlagen: [], geplant: [] });
    for (const zusatz of [
      { unterlagen: [ID], dateien: [] },
      { unterlagen: [], dateien: [ID] },
    ])
      await expect(als("vertrieb", mail.sendeMitDateien, { ...zusatz, versand })).rejects.toThrow(RECHT_FEHLT);
    await expect(als("vertrieb", mail.planeMitDateien, { unterlagen: [ID], versand })).rejects.toThrow(RECHT_FEHLT);
    expect(senden).not.toHaveBeenCalled();
  });

  it("hält das gewöhnliche Angebot von „vertrieb“ nicht auf", async () => {
    await als("vertrieb", mail.sendeMitDateien, { unterlagen: [], dateien: [], versand });
    await als("vertrieb", mail.planeMitDateien, { unterlagen: [], versand });
    expect(senden).toHaveBeenCalledTimes(2);
  });

  it("nimmt von Mitarbeitern eigene Dateien mit „verkauf“ an, Unterlagen erst mit „kontakte“", async () => {
    const verkauf: Rechte = { verkauf: "bearbeiten" };
    const beide: Rechte = { ...verkauf, kontakte: "lesen" };
    expect(await als("mitarbeiter", mail.holeMailUnterlagen, versand, verkauf)).toEqual({ darf: true, unterlagen: [], geplant: [] });
    expect(await als("mitarbeiter", mail.holeMailUnterlagen, versand, beide)).toEqual({ darf: true, unterlagen: ["vertrag"], geplant: ["geplant"] });
    expect(await als("mitarbeiter", mail.sendeMitDateien, { unterlagen: [], dateien: [ID], versand }, verkauf)).toEqual({ ok: true });
    await expect(als("mitarbeiter", mail.sendeMitDateien, { unterlagen: [ID], dateien: [], versand }, verkauf)).rejects.toThrow(RECHT_FEHLT);
    expect(await als("mitarbeiter", mail.sendeMitDateien, { unterlagen: [ID], dateien: [], versand }, beide)).toEqual({ ok: true });
  });

  it("behält geplante Unterlagen, wenn jemand den Termin ändert, der sie nicht sieht", async () => {
    await als("mitarbeiter", mail.planeMitDateien, { unterlagen: [], versand }, { verkauf: "bearbeiten" });
    expect(planeMit.mock.lastCall?.[1]).toEqual(["geplant"]);
    await als("inhaber", mail.planeMitDateien, { unterlagen: [], versand });
    expect(planeMit.mock.lastCall?.[1]).toEqual([]);
  });

  it("lässt geplante Unterlagen, wie sie sind, wenn das Formular sie nicht geladen hat", async () => {
    await als("inhaber", mail.planeMitDateien, { unterlagen: null, versand });
    expect(planeMit.mock.lastCall?.[1]).toEqual(["geplant"]);
    await als("inhaber", mail.sendeMitDateien, { unterlagen: null, dateien: [], versand });
    expect(sendeMit.mock.lastCall?.[1]).toEqual(["geplant"]);
    await als("inhaber", mail.sendeMitDateien, { unterlagen: [], dateien: [], versand });
    expect(sendeMit.mock.lastCall?.[1]).toEqual([]);
  });

  it("schickt geplante Unterlagen auch mit, wenn jemand sofort sendet, der sie nicht sieht", async () => {
    await als("mitarbeiter", mail.sendeMitDateien, { unterlagen: [], dateien: [], versand }, { verkauf: "bearbeiten" });
    expect(sendeMit.mock.lastCall?.[1]).toEqual(["geplant"]);
  });

  it("reicht Fehler des Versands mit Meldung und Feld an den Browser weiter", async () => {
    const abgelehnt = Object.assign(new Error("Keine gültige E-Mail-Adresse"), { felder: ["to"] });
    for (const aufruf of [
      () => als("inhaber", mail.sendeMitDateien, { unterlagen: [], dateien: [], versand }),
      () => als("inhaber", mail.planeMitDateien, { unterlagen: [], versand }),
    ]) {
      senden.mockRejectedValueOnce(abgelehnt);
      const fehler = await aufruf().catch((error: unknown) => userClientError(error));
      expect(fehler).toMatchObject({ message: "Keine gültige E-Mail-Adresse", felder: ["to"] });
    }
  });

  it("nimmt sie vom Inhaber an", async () => {
    expect(await als("inhaber", mail.holeMailUnterlagen, versand)).toEqual({ darf: true, unterlagen: ["vertrag"], geplant: ["geplant"] });
    expect(await als("inhaber", mail.sendeMitDateien, { unterlagen: [ID], dateien: [], versand })).toEqual({ ok: true });
  });
});
