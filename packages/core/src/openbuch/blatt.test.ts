import { describe, expect, it } from "vitest";
import { DEFAULT_DESIGN, designWithDefaults, letterheadDesignInputSchema } from "../letterhead-design.ts";
import { type Blatt, blattFehler, blattMitVorgaben, blattSchema, blattZahl, DEFAULT_BLATT, schriftGroessen, spaltenFolge, stehtImFenster } from "./blatt.ts";

const blatt = (mehr: Partial<Blatt>) => blattMitVorgaben(mehr);

describe("Feinheiten des Blatts", () => {
  it("ergänzt gespeicherte Gestaltung um die Vorgaben, auch einen Teil des Blatts", () => {
    expect(designWithDefaults({ accent: "#123456" }).blatt).toEqual(DEFAULT_BLATT);
    expect(designWithDefaults({ blatt: { seitenzahl: "aus" } as Blatt }).blatt).toEqual({ ...DEFAULT_BLATT, seitenzahl: "aus" });
    expect(letterheadDesignInputSchema.parse({ blatt: DEFAULT_DESIGN.blatt })).toEqual({ blatt: DEFAULT_BLATT });
  });

  it("ein älterer Stand ohne die neuen Bereiche behält seine Größen, die übrigen stehen wie im Layout", () => {
    const text = { groesse: 90, schnitt: "fett" as const };
    const gelesen = blattMitVorgaben(blattSchema.parse({ schrift: { text } }));
    expect(gelesen.schrift).toEqual({ ...DEFAULT_BLATT.schrift, text });
    expect(gelesen).toMatchObject({ absenderzeile: true, firmenanschrift: true, logoAnschrift: null });
  });

  it("jede Spalte steht genau einmal in der Reihenfolge, eine unbekannte oder neue bringt sie nicht durcheinander", () => {
    expect(spaltenFolge([])).toEqual(DEFAULT_BLATT.spaltenFolge);
    expect(spaltenFolge(["quantity", "description", "quantity", "pos", "net", "gibt-es-nicht"])).toEqual([
      "itemNumber",
      "gtin",
      "quantity",
      "unitPrice",
      "discount",
      "vat",
      "description",
    ]);
  });

  it("nennt je Zahl die Grenze und behandelt Unzulässiges beim Setzen wie leer", () => {
    expect(blattFehler(blatt({ textAb: 80 }), "textAb")).toContain("Mindestens 98\u00a0mm");
    expect(blattFehler(blatt({ logoProzent: 200 }), "logoProzent")).toContain("Höchstens 133\u00a0%");
    expect(blattZahl(blatt({ textAb: 80 }), "textAb")).toBeNull();
    expect(blattZahl(blatt({ textAb: 110 }), "textAb")).toBe(110);
  });

  it("der untere Rand der Folgeseiten ist nie größer als der auf der ersten", () => {
    expect(blattFehler(blatt({ randUntenFolge: 40 }), "randUntenFolge")).toContain("Höchstens so viel wie auf der ersten Seite, 34\u00a0mm");
    expect(blattFehler(blatt({ randUnten: 60, randUntenFolge: 40 }), "randUntenFolge")).toBeNull();
    expect(blattFehler(blatt({ randUnten: 60, randUntenFolge: 61 }), "randUntenFolge")).toContain("60\u00a0mm");
  });

  it("warnt, wenn die Anschrift aus dem Fenster nach DIN 5008 rückt", () => {
    expect(stehtImFenster(DEFAULT_BLATT)).toBe(true);
    expect(stehtImFenster(blatt({ anschriftLinks: 20, anschriftOben: 42 }))).toBe(true);
    expect(stehtImFenster(blatt({ anschriftLinks: 35 }))).toBe(false);
    expect(stehtImFenster(blatt({ anschriftOben: 30 }))).toBe(false);
  });

  it("nimmt nur Schriftgrößen in Schritten zu 5 % und kurze Spaltennamen", () => {
    const mit = (groesse: number) => ({ ...DEFAULT_BLATT, schrift: { ...DEFAULT_BLATT.schrift, text: { groesse, schnitt: "fett" } } });
    expect(blattSchema.safeParse(mit(110)).success).toBe(true);
    expect(blattSchema.safeParse(mit(112)).success).toBe(false);
    expect(blattSchema.safeParse(mit(200)).success).toBe(false);
    // Kleines bleibt lesbar, und eine größere Anschrift passte nicht ins Fenster
    const teil = (bereich: "sender" | "recipient" | "footer", groesse: number) =>
      blattSchema.safeParse({ schrift: { [bereich]: { groesse, schnitt: "layout" } } }).success;
    expect([teil("sender", 90), teil("sender", 85), teil("recipient", 120), teil("recipient", 125), teil("footer", 80)]).toEqual([
      true,
      false,
      true,
      false,
      false,
    ]);
    expect(schriftGroessen("text")).toHaveLength(11);
    expect(blattSchema.safeParse({ ...DEFAULT_BLATT, spaltenNamen: { quantity: "x".repeat(25) } }).success).toBe(false);
  });
});
