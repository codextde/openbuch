import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { leseStammdatendatei } from "./stammdatendatei.ts";
import { stammdatendateiXml } from "./stammdatendatei-testdatei.ts";

const bytes = (xml: string) => new TextEncoder().encode(xml);
const XML = stammdatendateiXml([
  {
    nummer: "10000001",
    name: "Muster &amp; Söhne BKK",
    zusatz: [
      ["2027-01-01", "2.9"],
      ["2025-01-01", "2.45"],
    ],
    umlagen: [
      [
        "2026-01-01",
        [
          ["70.00", "2.10"],
          ["50.00", "1.30"],
        ],
        "0.44",
      ],
      ["2025-01-01", [["70.00", "2.40"]], "0.40"],
    ],
  },
  {
    nummer: "10000002",
    name: "Alte BKK",
    ende: { bis: "2026-12-31", nachfolger: "10000001" },
    zusatz: [["2026-01-01", "3.00"]],
    umlagen: [["2026-01-01", [["60.00", "1.00"]], "0.20"]],
  },
  { nummer: "10000003", name: "Landwirtschaft", art: "20" },
]);

describe("Stammdatendatei der Sozialversicherung (§ 98a SGB IV, Spezifikation 3.4 der ITSG)", () => {
  it("führt Zusatzbeitrag und Umlagen je Beginn zusammen, aus ZIP und XML", () => {
    const erwartet = {
      stand: "2026-12-30",
      kassen: [
        {
          betriebsnummer: "10000001",
          name: "Muster & Söhne BKK",
          ende: null,
          saetze: [
            { gueltigAb: "2025-01-01", zusatzbeitrag: 245, u1Tarife: [{ erstattung: 7000, satz: 240 }], u1Allgemein: 7000, u2: 40 },
            {
              gueltigAb: "2026-01-01",
              zusatzbeitrag: 245,
              u1Tarife: [
                { erstattung: 7000, satz: 210 },
                { erstattung: 5000, satz: 130 },
              ],
              u1Allgemein: 7000,
              u2: 44,
            },
            expect.objectContaining({ gueltigAb: "2027-01-01", zusatzbeitrag: 290, u2: 44 }),
          ],
        },
        expect.objectContaining({ betriebsnummer: "10000002", ende: { bis: "2026-12-31", nachfolger: "10000001" } }),
      ],
    };
    expect(leseStammdatendatei(bytes(XML))).toEqual(erwartet);
    expect(leseStammdatendatei(zipSync({ "ESDD0-GES_V300_20261230.XML": bytes(XML) }))).toEqual(erwartet);
  });

  it("lehnt andere Dateien und Versionen ab", () => {
    expect(() => leseStammdatendatei(bytes("<Beitragssatzdatei/>"))).toThrow("keine Stammdatendatei");
    expect(() => leseStammdatendatei(zipSync({ "liste.txt": bytes("x") }))).toThrow("keine XML-Datei");
    expect(() => leseStammdatendatei(bytes(stammdatendateiXml([{ nummer: "1", name: "x" }], "4.0.0")))).toThrow("Version 4.0.0");
    expect(() => leseStammdatendatei(bytes(XML.replace("<Stammdatendatei", '<!DOCTYPE x [<!ENTITY a "b">]><Stammdatendatei')))).toThrow(
      "keine Stammdatendatei",
    );
  });
});
