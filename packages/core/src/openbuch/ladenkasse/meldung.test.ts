import { describe, expect, it } from "vitest";
import { einenMonatSpaeter, kassenMeldepflichten, type Meldekasse } from "./meldung.ts";

const kasse: Meldekasse = { inBetriebAm: "2027-01-31", ausserBetriebAm: null, tse: { seriennummer: "alt", inBetriebAm: "2027-01-31" }, mitgeteilt: [] };
const gemeldet: Meldekasse["mitgeteilt"] = [{ anlass: "inbetriebnahme", tseSeriennummer: "alt" }];

describe("Mitteilung nach § 146a Abs. 4 AO", () => {
  it("die Frist endet am selben Tag des nächsten Monats, höchstens an dessen letztem", () => {
    expect(einenMonatSpaeter("2027-01-15")).toBe("2027-02-15");
    expect(einenMonatSpaeter("2027-01-31")).toBe("2027-02-28");
    expect(einenMonatSpaeter("2028-01-31")).toBe("2028-02-29");
    expect(einenMonatSpaeter("2027-12-31")).toBe("2028-01-31");
  });

  it("eine Kasse ist zu melden, sobald sie in Betrieb ist, und noch einmal am Ende", () => {
    expect(kassenMeldepflichten({ ...kasse, inBetriebAm: null }, "2027-02-01")).toEqual([]);
    expect(kassenMeldepflichten(kasse, "2027-02-01")).toEqual([{ anlass: "inbetriebnahme", frist: "2027-02-28" }]);
    expect(kassenMeldepflichten({ ...kasse, mitgeteilt: gemeldet }, "2027-06-01")).toEqual([]);
    expect(kassenMeldepflichten({ ...kasse, mitgeteilt: gemeldet, ausserBetriebAm: "2027-05-10" }, "2027-06-01")).toEqual([
      { anlass: "ausserbetriebnahme", frist: "2027-06-10" },
    ]);
  });

  it("der Wechsel der TSE gehört erst ab 2028 dazu", () => {
    const gewechselt: Meldekasse = { ...kasse, mitgeteilt: gemeldet, tse: { seriennummer: "neu", inBetriebAm: "2027-11-05" } };
    expect(kassenMeldepflichten(gewechselt, "2027-12-31")).toEqual([]);
    expect(kassenMeldepflichten(gewechselt, "2028-01-02")).toEqual([{ anlass: "aenderung", frist: "2028-02-01" }]);
    expect(kassenMeldepflichten({ ...gewechselt, tse: { seriennummer: "neu", inBetriebAm: "2028-03-05" } }, "2028-03-06")).toEqual([
      { anlass: "aenderung", frist: "2028-04-05" },
    ]);
  });
});
