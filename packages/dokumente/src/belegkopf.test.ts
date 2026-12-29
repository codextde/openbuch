import { describe, expect, it } from "vitest";
import { leistungsZeile, rechnungsleistung, rechnungstitel } from "./belegkopf.ts";
import { invoiceFilename } from "./dateiname.ts";
import { texts } from "./i18n.ts";

const t = texts("de");

describe("Titel eines Belegs", () => {
  it("nennt die Rechnung darunter, wenn man sie am Titel nicht erkennt", () => {
    expect(rechnungstitel({ kind: "rechnung" }, t)).toEqual({ title: "Rechnung", art: null });
    expect(rechnungstitel({ kind: "rechnung", title: "Honorarrechnung" }, t)).toEqual({ title: "Honorarrechnung", art: null });
    expect(rechnungstitel({ kind: "rechnung", title: "Honorarnote" }, t)).toEqual({ title: "Honorarnote", art: "Rechnung" });
  });

  it("steht im Dateinamen", () => {
    const datei = { kind: "rechnung" as const, number: "RE-2026-1", language: "de" as const, format: "zugferd" as const, seller: { name: "Muster GmbH" } };
    expect(invoiceFilename({ ...datei, title: "Honorarnote" }, "pdf")).toBe("Honorarnote-RE-2026-1-Muster-GmbH.pdf");
    expect(invoiceFilename({ ...datei, title: null }, "pdf")).toBe("Rechnung-RE-2026-1-Muster-GmbH.pdf");
  });
});

describe("Datum der Leistung", () => {
  const zeitraum = { serviceFrom: "2026-03-02", serviceTo: "2026-03-06" };

  it("heißt Leistung oder Lieferung, als Tag oder Zeitraum", () => {
    expect(leistungsZeile(zeitraum, t)?.label).toBe("Leistungszeitraum");
    expect(leistungsZeile({ ...zeitraum, dateKind: "lieferung" }, t)?.label).toBe("Lieferzeitraum");
    expect(leistungsZeile({ serviceFrom: "2026-03-02", dateKind: "lieferung" }, t)).toEqual({ label: "Lieferdatum", value: "02.03.2026" });
    expect(leistungsZeile({}, t)).toBeNull();
  });

  it("auf der Rechnung steht immer eins, zur Not als Hinweis auf das Rechnungsdatum", () => {
    expect(rechnungsleistung({ issueDate: "2026-03-09" }, t)).toEqual({ label: "Leistungsdatum", value: "09.03.2026" });
    expect(rechnungsleistung({ issueDate: "2026-03-09", dateKind: "rechnungsdatum" }, t)).toEqual({
      label: "Leistungsdatum",
      value: "entspricht dem Rechnungsdatum",
    });
    expect(rechnungsleistung({ issueDate: "2026-03-09", dateKind: "rechnungsdatum", ...zeitraum }, t).label).toBe("Leistungszeitraum");
  });
});
