import { expect, it } from "vitest";
import { zahlungsaufschubHinweis } from "./zahlungsaufschub.ts";

const rechnung = { privatperson: true, rechnungsdatum: "2027-01-10", leistungstag: "2027-01-10", faellig: "2027-03-02" };

it("weist ab dem 51. Tag nach der Leistung auf § 506 BGB hin, nur bei Privatpersonen", () => {
  // 10. Januar + 50 Tage = 1. März 2027
  expect(zahlungsaufschubHinweis({ ...rechnung, faellig: "2027-03-01" })).toBeNull();
  expect(zahlungsaufschubHinweis(rechnung)).toContain("§ 506 Abs. 1 BGB");
  expect(zahlungsaufschubHinweis({ ...rechnung, privatperson: false })).toBeNull();
});

it("zählt ab der Leistung, auch wenn sie nach der Rechnung liegt", () => {
  expect(zahlungsaufschubHinweis({ ...rechnung, leistungstag: "2027-02-10", faellig: "2027-03-31" })).toBeNull();
  // Rechnung im Voraus: 1. April ist der 50. Tag nach der Leistung vom 10. Februar
  expect(zahlungsaufschubHinweis({ ...rechnung, leistungstag: "2027-02-10", faellig: "2027-04-02" })).toContain("Regeln für Verbraucherdarlehen");
});

it("sagt bei einer spät geschriebenen Rechnung, dass die Rechtslage offen ist", () => {
  // 10. Januar bis 9. Mai 2027: 21 + 28 + 31 + 30 + 9 = 119 Tage nach der Leistung, 50 Tage nach der Rechnung
  const spaet = { ...rechnung, rechnungsdatum: "2027-03-20", faellig: "2027-05-09" };
  expect(zahlungsaufschubHinweis(spaet)).toMatch(/^Fällig 119 Tage nach der Leistung\. .*ist offen/);
  expect(zahlungsaufschubHinweis({ ...spaet, faellig: "2027-05-10" })).toContain("Regeln für Verbraucherdarlehen");
  // Bis zum 50. Tag nach der Leistung, 1. März, ist auch eine spätere Rechnung frei
  expect(zahlungsaufschubHinweis({ ...rechnung, rechnungsdatum: "2027-02-20", faellig: "2027-03-01" })).toBeNull();
});

it("gilt erst seit dem 20. November 2026; ohne Fälligkeit kein Hinweis", () => {
  expect(zahlungsaufschubHinweis({ ...rechnung, rechnungsdatum: "2026-11-19", leistungstag: "2026-11-19" })).toBeNull();
  expect(zahlungsaufschubHinweis({ ...rechnung, faellig: "" })).toBeNull();
});
