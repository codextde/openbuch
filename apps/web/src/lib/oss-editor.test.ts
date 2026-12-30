import { describe, expect, it } from "vitest";
import { mitOssZielland, mitSatzLand, ossSatz, ossSatzOptionen, satzDerPosition } from "./oss-editor.ts";
import { emptyLine } from "./editor-lines.ts";

const details = (country: string) => ({ exemption: null, ancillary: null, assetDisposal: false, foreignPlace: { country, noForeignVat: false } });
const TAG = "2026-07-10";

describe("Sätze des Ziellands in den Positionen", () => {
  const frankreich = ossSatz("oss_ware", details("FR"), TAG);

  it("gilt nur mit der Steuer des Ziellands und einem Land des One-Stop-Shop", () => {
    expect(frankreich).toEqual({ land: "FR", tag: TAG });
    expect(ossSatz("oss_ware", details("MC"), TAG)).toEqual({ land: "FR", tag: TAG });
    expect(ossSatz("oss_ware", details("CH"), TAG)).toBeNull();
    expect(ossSatz("regulaer", details("FR"), TAG)).toBeNull();
  });

  it("nimmt den Regelsatz, bis für dieses Land ein anderer gewählt ist", () => {
    expect(satzDerPosition({ taxRate: 1900 }, frankreich)).toBe(2000);
    expect(satzDerPosition({ taxRate: 550, satzLand: "FR" }, frankreich)).toBe(550);
    // 5,5 % war für Frankreich gewählt und gilt nach dem Wechsel des Landes nicht mehr
    expect(satzDerPosition({ taxRate: 550, satzLand: "FR" }, ossSatz("oss_ware", details("AT"), TAG))).toBe(2000);
    expect(satzDerPosition({ taxRate: 2000, satzLand: "FR" }, null)).toBe(1900);
    expect(satzDerPosition({ taxRate: 700 }, null)).toBe(700);
  });

  it("behält die Sätze gespeicherter Positionen und bietet die des Landes an", () => {
    const madeira = mitOssZielland("oss_ware", null, { land: "PT", plz: "9000-018" });
    expect(madeira?.foreignPlace).toEqual({ country: "PT", noForeignVat: false, postalCode: "9000-018" });
    expect(satzDerPosition({ taxRate: 1900 }, ossSatz("oss_ware", madeira, TAG))).toBe(2200);
    expect(satzDerPosition({ taxRate: 1900 }, ossSatz("oss_ware", mitOssZielland("oss_ware", madeira, { land: "PT", plz: "1990-096" }), TAG))).toBe(2300);
    expect(mitSatzLand([emptyLine("Stk.", 550)], "oss_ware", details("FR"))[0]).toMatchObject({ taxRate: 550, satzLand: "FR" });
    expect(ossSatzOptionen(frankreich!).map((o) => o.value)).toEqual(["2000", "1000", "550", "210"]);
  });

  it("belegt das Land vor: Ware nach der Lieferanschrift, Digitales nach dem Kunden, außerhalb keines", () => {
    const kunde = { land: "AT", plz: "1010" };
    expect(mitOssZielland("oss_ware", null, kunde, { land: "FR", plz: "69002" })?.foreignPlace?.country).toBe("FR");
    expect(mitOssZielland("oss_digital", null, kunde, { land: "FR", plz: "69002" })?.foreignPlace?.country).toBe("AT");
    expect(mitOssZielland("oss_ware", null, { land: "ES", plz: "35001" })?.foreignPlace).toBeNull();
    expect(mitOssZielland("regulaer", null, kunde)).toBeNull();
  });
});
