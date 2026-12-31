import { describe, expect, it } from "vitest";
import type { PfaendungStand } from "../../server/modules/lohn/index.ts";
import { pfaendungLesen, pfaendungText, pfaendungTexte } from "./pfaendung.ts";

const PFAENDUNG: PfaendungStand = {
  ...{ id: "11111111-1111-4111-8111-111111111111", art: "pfaendung", glaeubiger: "Muster Inkasso", aktenzeichen: "" },
  ...{ zugestelltAm: "2026-10-05", zugestelltUm: "", ab: "2026-10-01", bis: null, forderung: 300_00, unterhaltspflichten: 1 },
  ...{ freibetrag: null, betrag: null, iban: "", zweck: "", erklaertAm: null },
  ...{ einbehalten: 0, abrechnungen: 0, angerechnet: 120_82 },
};
const text = (p: Partial<PfaendungStand>) => pfaendungText({ ...PFAENDUNG, ...p }).replaceAll("\u00a0", " ");

describe("Stand einer Pfändung", () => {
  it("zählt nach einer Korrektur, was der Gläubiger schon hat", () => {
    expect(text({})).toContain("Einbehalten 0,00 € von 300,00 €, 120,82 € zu viel überwiesen, offen 179,18 €.");
    expect(text({ einbehalten: 120_82 })).toContain("Einbehalten 120,82 € von 300,00 €, offen 179,18 €.");
    expect(text({ angerechnet: 300_00 })).toContain("erledigt");
  });

  it("nennt die Uhrzeit der Zustellung und behält sie beim Ändern", () => {
    expect(text({ zugestelltUm: "09:30" })).toContain("5.10.2026 um 09:30 Uhr");
    expect(pfaendungLesen(pfaendungTexte({ ...PFAENDUNG, zugestelltUm: "09:30" }, "2026-10")).werte).toMatchObject({ zugestelltUm: "09:30" });
  });
});
