import { describe, expect, it } from "vitest";
import { type DeliveryNoteDocument, deliveryNotePdfData } from "../order.ts";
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
