import { ebilanzZuordnung } from "@haben/core";
import { expect, it } from "vitest";
import { ebilanzPruefen, ebilanzWerte } from "./xbrl.ts";

it.each([
  ["6.9", "SKR03", "4930", "4940", "1200"],
  ["6.10", "SKR04", "6815", "6820", "1800"],
] as const)(
  "Bürobedarf und Fachliteratur eines Einzelunternehmens sind keine Verwaltungskosten (%s, %s)",
  (taxonomie, kontenrahmen, buero, literatur, bank) => {
    const { zuordnung, fehlend } = ebilanzZuordnung(
      kontenrahmen,
      [
        { account: buero, saldo: 100_00 },
        { account: literatur, saldo: 50_00 },
        { account: bank, saldo: -150_00 },
      ],
      true,
    );
    expect(fehlend).toEqual([]);
    const summen = ebilanzPruefen({
      year: 2026,
      taxonomie,
      rechtsform: "einzelunternehmen",
      werte: ebilanzWerte(zuordnung, taxonomie, true),
      anlagen: [],
      bvv: { eigenkapitalVorjahr: 0, einlagen: 0, ausschuettungen: 0 },
    });
    expect(summen.get("is.netIncome.regular.operatingTC.otherCost.otherOrdinary")).toBe(150_00);
  },
);
