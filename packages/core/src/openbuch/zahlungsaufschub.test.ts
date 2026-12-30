import { expect, it } from "vitest";
import { zahlungsaufschubHinweis } from "./zahlungsaufschub.ts";

const rechnung = { privatperson: true, rechnungsdatum: "2027-01-10", leistungstag: "2027-01-10", faellig: "2027-03-02" };

it("weist ab dem 51. Tag nach der Leistung auf § 506 BGB hin, nur bei Privatpersonen", () => {
  // 10. Januar + 50 Tage = 1. März 2027
  expect(zahlungsaufschubHinweis({ ...rechnung, faellig: "2027-03-01" })).toBeNull();
  expect(zahlungsaufschubHinweis(rechnung)).toContain("§ 506 Abs. 1 BGB");
  expect(zahlungsaufschubHinweis({ ...rechnung, privatperson: false })).toBeNull();
});

it("zählt ab der Leistung, wenn sie nach der Rechnung liegt, und lässt spät geschriebene Rechnungen in Ruhe", () => {
  expect(zahlungsaufschubHinweis({ ...rechnung, leistungstag: "2027-02-10", faellig: "2027-03-31" })).toBeNull();
  // Leistung im Oktober, 14 Tage Ziel: zinslose Stundung einer bestehenden Forderung (§ 506 Abs. 1 Satz 2 Nr. 3 BGB)
  expect(zahlungsaufschubHinweis({ ...rechnung, leistungstag: "2026-10-01", faellig: "2027-01-24" })).toBeNull();
});

it("gilt erst seit dem 20. November 2026; ohne Fälligkeit kein Hinweis", () => {
  expect(zahlungsaufschubHinweis({ ...rechnung, rechnungsdatum: "2026-11-19", leistungstag: "2026-11-19" })).toBeNull();
  expect(zahlungsaufschubHinweis({ ...rechnung, faellig: "" })).toBeNull();
});
