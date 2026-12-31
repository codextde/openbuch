import { describe, expect, it } from "vitest";
import { type GebuchterTag, kassentagStand } from "./kassentag.ts";

const tag = { datum: "2026-10-05", zNummer: 7, kasse: "", kassenId: "K1", umsatz: 11_900 };
const da = (werte: Partial<GebuchterTag> = {}): GebuchterTag => ({ datum: "2026-10-05", zNummer: 7, kasse: "", kassenId: null, umsatz: 11_900, ...werte });
const art = (neu: Partial<typeof tag> & { zNummer?: number | null }, ...gebuchte: GebuchterTag[]) =>
  kassentagStand({ ...tag, ...neu } as typeof tag, gebuchte).art;

describe("Kassenabschluss gegen das Kassenbuch", () => {
  it("erkennt denselben Abschluss an der ID der Kasse, auch nach dem Umbenennen, und am Namen", () => {
    expect(art({}, da())).toBe("da");
    expect(art({ kasse: "Theke" }, da({ kassenId: "K1" }))).toBe("da");
    expect(art({ kasse: " THEKE " }, da({ kasse: "Theke" }))).toBe("da");
    expect(art({ zNummer: null }, da({ zNummer: 3 }))).toBe("da");
    expect(art({})).toBe("neu");
    expect(art({}, da({ datum: "2026-10-04", zNummer: 6 }))).toBe("neu");
  });

  it("sperrt dieselbe Nummer mit einem anderen Tag oder aus einer anderen Kasse, solange der Name gleich ist", () => {
    expect(kassentagStand(tag, [da({ datum: "2026-03-01" })])).toMatchObject({ art: "konflikt", text: expect.stringContaining("01.03.2026") });
    expect(art({ kasse: "Bar" }, da({ datum: "2026-03-01" }))).toBe("neu");
    expect(art({ kasse: "Bar" }, da({ datum: "2026-03-01", kassenId: "K1" }))).toBe("konflikt");
    expect(art({}, da({ kassenId: "K2" }))).toBe("konflikt");
    expect(kassentagStand(tag, [da({ umsatz: 5_000 })])).toMatchObject({ art: "konflikt", text: expect.stringContaining("50,00 €") });
  });

  it("warnt, wenn an dem Tag schon Einnahmen stehen", () => {
    expect(kassentagStand({ ...tag, kasse: "Theke" }, [da({ kasse: "Alt", zNummer: 9 })])).toMatchObject({
      art: "warnung",
      text: expect.stringContaining("(Z 9, Alt)"),
    });
    expect(art({ kasse: "K1" }, da({ kasse: "K2", kassenId: "K2" }))).toBe("warnung");
    expect(art({ kasse: "K1" }, da({ kasse: "K2", kassenId: "K2", umsatz: 5_000 }))).toBe("neu");
    expect(kassentagStand(tag, [da({ kasse: null, zNummer: null })])).toMatchObject({ art: "warnung", text: expect.stringContaining("Bareinnahme") });
    expect(art({ zNummer: null }, da({ kasse: null, zNummer: null }))).toBe("warnung");
  });
});
