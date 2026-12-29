import { describe, expect, it } from "vitest";
import { type Bericht, berichtCsv } from "./bericht.ts";

const bericht: Bericht = {
  titel: "Offene Posten",
  firma: "Muster GmbH",
  kopf: [["Stand", "31.12.2026"]],
  quer: true,
  hinweise: ["Beträge in Euro."],
  tabellen: [
    {
      titel: "Kunden",
      spalten: [{ titel: "Kunde" }, { titel: "Offen", rechts: true }],
      zeilen: [
        { zellen: ["=Nordwerk; Söhne", 119_000], art: "gruppe" },
        { zellen: [null, -500], art: "unter" },
      ],
    },
    { spalten: [{ titel: "Leer" }], zeilen: [], leer: "Nichts offen." },
  ],
};

describe("berichtCsv", () => {
  it("schreibt Kopf, Tabellen und Hinweise untereinander, Beträge mit Komma und ohne Formeln", () => {
    expect(berichtCsv(bericht)).toBe(
      `\ufeff${[
        "Offene Posten",
        "Firma;Muster GmbH",
        "Stand;31.12.2026",
        "",
        "Kunden",
        "Kunde;Offen",
        `"'=Nordwerk; Söhne";1190,00`,
        ";-5,00",
        "",
        "Nichts offen.",
        "",
        "Beträge in Euro.",
      ].join("\r\n")}\r\n`,
    );
  });
});
