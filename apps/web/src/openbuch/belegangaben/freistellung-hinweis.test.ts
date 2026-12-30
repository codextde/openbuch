import { describe, expect, it } from "vitest";
import { freistellungHinweis } from "./freistellung-hinweis.ts";

/** Gelten muss die Bescheinigung bei der Zahlung (§ 48 Abs. 2 Satz 1 EStG) */
describe("Hinweis zur Freistellungsbescheinigung", () => {
  const alt = { validFrom: "2024-01-01", validTo: "2026-12-31" };
  const neu = { validFrom: "2027-01-01", validTo: "2029-12-31" };

  it("warnt, wenn sie vor der Fälligkeit abläuft und keine neue hinterlegt ist", () => {
    expect(freistellungHinweis([alt], "2026-12-20", "2027-01-03")).toEqual({ art: "warnung", text: expect.stringContaining("bis 31.12.2026") });
    expect(freistellungHinweis([alt, neu], "2026-12-20", "2027-01-03")).toEqual({ art: "ok", text: expect.stringContaining("gilt bis 31.12.2029") });
    expect(freistellungHinweis([alt], "2026-12-01", "2026-12-15").art).toBe("ok");
  });

  it("sagt, wenn weder am Rechnungstag noch bei der Zahlung eine gilt", () => {
    expect(freistellungHinweis([alt], "2027-02-01", "2027-02-15")).toEqual({ art: "fehlt", text: expect.stringContaining("Am 01.02.2027 gilt keine") });
    expect(freistellungHinweis([neu], "2026-12-20", "2027-01-03").art).toBe("ok");
    expect(freistellungHinweis([alt], "2026-12-20", null).art).toBe("ok");
  });
});
