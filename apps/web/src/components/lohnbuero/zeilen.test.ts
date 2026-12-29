import type { LohnbueroFirma } from "@haben/core";
import { describe, expect, it } from "vitest";
import { artGruppen, ausZeilen, firmaImMonat, type FormZeile, formFehler, leereZeile, startZeilen, zuBuchen } from "./zeilen.ts";

const EINZEL: LohnbueroFirma = { kontenrahmen: "SKR03", rechtsform: "einzelunternehmen", kleinunternehmer: false };
const GMBH: LohnbueroFirma = { kontenrahmen: "SKR04", rechtsform: "gmbh", kleinunternehmer: false };
const STELLEN = [
  { id: "a", dimension: "kost1" as const, code: "100", name: "Büro", archivedAt: null },
  { id: "b", dimension: "kost2" as const, code: "P7", name: "Projekt", archivedAt: null },
];

const zeile = (key: number, art: FormZeile["art"], betrag: string, weiteres: Partial<FormZeile> = {}): FormZeile => ({
  ...leereZeile(key, art === "netto" ? "haben" : "soll", art),
  betrag,
  ...weiteres,
});

describe("Zeilen der Lohnbuchung im Formular", () => {
  it("bucht nur Zeilen mit Betrag und schickt Kostenstellen mit ihrer Kennung", () => {
    const zeilen = [...startZeilen(), zeile(9, "gehaelter", "3.000,50", { kost1: "a", kost2: "b", text: " Büro " })];
    expect(zuBuchen(zeilen, STELLEN)).toEqual([{ art: "gehaelter", betrag: 300_050, text: "Büro", ustBrutto: null, kost1: "100", kost2: "P7" }]);
  });

  it("liest eine Buchung ins Formular und zurück", () => {
    const gebucht = [
      { art: "gehaelter" as const, betrag: 300_000, text: null, ustBrutto: null, kost1: "100", kost2: null },
      { art: "sachbezugKfz" as const, betrag: 25_000, text: "Wagen 1", ustBrutto: 50_000, kost1: null, kost2: null },
      { art: "netto" as const, betrag: -1_250, text: null, ustBrutto: null, kost1: null, kost2: null },
    ];
    const { zeilen, fehlend } = ausZeilen(gebucht, STELLEN);
    expect(fehlend).toEqual([]);
    expect(zeilen.map((z) => [z.seite, z.betrag, z.ustBrutto])).toEqual([
      ["soll", "3.000,00", ""],
      ["haben", "250,00", "500,00"],
      ["haben", "-12,50", ""],
    ]);
    expect(zuBuchen(zeilen, STELLEN)).toEqual(gebucht);
  });

  it("nennt Kostenstellen einer Datei, die es nicht gibt", () => {
    expect(ausZeilen([{ art: "loehne", betrag: 1, kost1: "999" }], STELLEN).fehlend).toEqual(["999"]);
  });

  it("verwirft den Wert für die Umsatzsteuer, wenn die Art keine mehr hat", () => {
    expect(zuBuchen([zeile(1, "gehaelter", "10,00", { ustBrutto: "20,00" })], [])[0]!.ustBrutto).toBeNull();
  });

  it("meldet fehlende Art und unlesbaren Betrag am Feld, den Unterschied der Seiten erst danach", () => {
    const fehler = formFehler([zeile(1, "", "10,00"), zeile(2, "netto", "zehn")], EINZEL);
    expect(Object.keys(fehler.felder)).toEqual(["1.art", "2.betrag"]);
    expect(fehler.buchung).toBeNull();
    const ungleich = formFehler([zeile(1, "gehaelter", "10,00"), zeile(2, "netto", "9,00")], EINZEL);
    expect(ungleich.felder).toEqual({});
    expect(ungleich.buchung).toMatch(/Unter „Zu zahlen und einbehalten“ fehlen 1,00/);
    expect(formFehler([zeile(1, "gehaelter", "10,00"), zeile(2, "netto", "10,00")], EINZEL)).toEqual({ felder: {}, buchung: null });
    expect(formFehler(startZeilen(), EINZEL).buchung).toBe("Trage mindestens eine Zeile mit Betrag ein.");
  });

  it("bietet nur an, was es in Rechtsform und Besteuerung gibt", () => {
    const arten = (firma: LohnbueroFirma, seite: "soll" | "haben", gewaehlt = "") =>
      artGruppen(seite, firma, gewaehlt).flatMap((g) => g.options.map((o) => o.value));
    expect(arten(EINZEL, "soll")).toContain("ehegatte");
    expect(arten(EINZEL, "soll")).not.toContain("ggf");
    expect(arten(GMBH, "soll")).toContain("ggf");
    expect(arten(GMBH, "soll")).not.toContain("ehegatte");
    expect(arten({ ...GMBH, kleinunternehmer: true }, "haben")).not.toContain("sachbezugKfz");
    // Eine übernommene Zeile behält ihre Art; warum sie nicht geht, sagt der Fehler am Feld
    expect(arten({ ...GMBH, kleinunternehmer: true }, "haben", "sachbezugKfz")).toContain("sachbezugKfz");
    expect(arten({ ...GMBH, kleinunternehmer: true }, "haben")).toContain("sachbezugKleinunternehmer");
    expect(arten(GMBH, "haben")).not.toContain("sachbezugKleinunternehmer");
    expect(arten(GMBH, "soll")).toContain("aagForderung");
    expect(arten(GMBH, "haben")).not.toContain("aagForderung");
  });

  it("richtet sich nach dem Status im Monat der Abrechnung, nicht nach dem von heute", () => {
    const kleinunternehmerStand = {
      aenderungen: [
        { date: "2025-01-01", value: true },
        { date: "2027-01-01", value: false, ab: true },
      ],
      aktuell: false,
    };
    const firma = { kontenrahmen: "SKR04" as const, rechtsform: "gmbh" as const, kleinunternehmerStand };
    expect(firmaImMonat(firma, "2026-12")).toEqual({ kontenrahmen: "SKR04", rechtsform: "gmbh", kleinunternehmer: true });
    expect(firmaImMonat(firma, "2027-01").kleinunternehmer).toBe(false);
  });
});
