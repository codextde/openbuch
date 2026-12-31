import { describe, expect, it } from "vitest";
import { texts } from "../i18n.ts";
import { type DeliveryNoteDocument, deliveryNotePdfData, type NumberedConfirmationDocument, numberedConfirmationPdfData } from "../order.ts";
import { sampleDocument } from "../samples.ts";

describe("eigener Titel des Lieferscheins", () => {
  const { seller, buyer, lines } = sampleDocument();
  const doc: DeliveryNoteDocument = { number: "LS-1", date: "2026-10-02", deliveryDate: "2026-09-30", seller, buyer, lines };
  const label = (extra: Partial<DeliveryNoteDocument>) => deliveryNotePdfData({ ...doc, ...extra }).meta.find(({ value }) => /30.*2026/.test(value))?.label;

  it("steht über dem Blatt und im Fenstertitel; nennt er eine Leistung, heißt das Datum so", () => {
    expect(deliveryNotePdfData({ ...doc, title: "Arbeitsnachweis" })).toMatchObject({ title: "Arbeitsnachweis", docTitle: "Arbeitsnachweis LS-1" });
    expect([label({}), label({ title: "Packliste" }), label({ title: "Arbeitsnachweis" })]).toEqual(["Lieferdatum", "Lieferdatum", "Leistungsdatum"]);
    expect(label({ title: "Work record", language: "en" })).toBe("Date of service");
  });

  it("unter einem eigenen Titel steht, was es ist, unter dem üblichen nichts", () => {
    const bezug = (title?: string, language: "de" | "en" = "de") => deliveryNotePdfData({ ...doc, language, ...(title ? { title } : {}) }).reference;
    expect([bezug(), bezug("Leistungsnachweis"), bezug("Sammel-Lieferschein"), bezug("Work record", "en")]).toEqual([
      null,
      "Lieferschein",
      null,
      "Delivery note",
    ]);
    const { kind: _, dueDate: __, ...rechnung } = sampleDocument();
    const bestaetigung = (title?: string, language: "de" | "en" = "de") =>
      numberedConfirmationPdfData({ ...rechnung, language, ...(title ? { title } : {}) } as NumberedConfirmationDocument).reference;
    expect([bestaetigung(), bestaetigung("Bestellbestätigung"), bestaetigung("Booking confirmation", "en")]).toEqual([
      null,
      "Auftragsbestätigung",
      "Order confirmation",
    ]);
  });

  it("an der Position der Rechnung heißt der Tag der Lieferung auch mit eigenem Titel so (§ 31 Abs. 4 UStDV)", () => {
    const [de, en] = [texts("de"), texts("en")].map((t) => t.lineDeliveryNote("LS-2026-001", t.date("2026-11-15"), "Leistungsnachweis"));
    expect(de).toBe("Leistungsnachweis LS-2026-001, geliefert am 15.11.2026");
    expect(en).toBe(`Leistungsnachweis LS-2026-001, delivered on ${texts("en").date("2026-11-15")}`);
    expect(texts("de").lineDeliveryNote("LS-2026-001", "15.11.2026")).toBe("Lieferschein LS-2026-001, geliefert am 15.11.2026");
  });

  it("nennt den Bezug mit dessen Titel", () => {
    const { meta } = deliveryNotePdfData({
      ...doc,
      reference: { kind: "auftragsbestaetigung", number: "AB-1", issueDate: "2026-09-01", title: "Bestellbestätigung" },
      replaces: { number: "LS-0", date: "2026-09-30", title: "Leistungsnachweis" },
    });
    expect(meta).toContainEqual({ label: "Zu Bestellbestätigung", value: "AB-1 (01.09.2026)" });
    expect(meta).toContainEqual({ label: "Korrektur zu", value: "Leistungsnachweis LS-0 (30.09.2026)", group: "referenz" });
  });
});
