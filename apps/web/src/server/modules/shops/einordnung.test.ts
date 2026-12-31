import type { ShopBestellung, ShopPosition } from "@haben/import";
import { describe, expect, it } from "vitest";
import { einordnen, gebietVon, leistungVon, type Steuerlage } from "./einordnung.ts";
import { anteilig } from "./erstattung.ts";

const lage: Steuerlage = { leistung: "ware", kleinunternehmer: false, zielland: false, tag: "2026-12-01" };
const position = (brutto: number, satz: number | null, mehr: Partial<ShopPosition> = {}): ShopPosition => ({
  id: "1",
  art: "artikel",
  bezeichnung: "Tasse",
  artikelnummer: "",
  menge: 1,
  brutto,
  steuer: satz ? Math.round(brutto - brutto / (1 + satz / 10_000)) : 0,
  satz,
  versand: null,
  ...mehr,
});
const anschrift = (land: string, plz = "10115") => ({ name: "Erika Muster", firma: "", strasse: "Weg 1", zusatz: "", plz, ort: "Ort", land });
const bestellung = (positionen: ShopPosition[], land = "DE", mehr: Partial<ShopBestellung> = {}): ShopBestellung => ({
  id: "1",
  nummer: "1",
  waehrung: "EUR",
  brutto: positionen.reduce((s, p) => s + p.brutto, 0),
  bestelltAm: "2026-12-01",
  bezahltAm: "2026-12-01",
  geliefertAm: null,
  storniert: false,
  test: false,
  zahlungsart: { id: "", name: "" },
  zahlungsreferenz: "",
  mitGutschein: 0,
  gebuehr: 0,
  email: "",
  ustId: "",
  rechnung: anschrift(land),
  lieferung: null,
  positionen,
  erstattungen: [],
  geaendertAm: "2026-12-01T00:00:00Z",
  ...mehr,
});
const urteil = (b: ShopBestellung, mehr: Partial<Steuerlage> = {}) => {
  const u = einordnen(b, { ...lage, ...mehr });
  return u.ok ? u.behandlung : u.grund;
};

describe("Umsatzsteuer einer Bestellung", () => {
  it.each([
    ["Inland, gemischte Sätze", bestellung([position(1070, 700), position(1190, 1900)]), {}, "regulaer"],
    ["Privat in Frankreich vor dem Wechsel", bestellung([position(1190, 1900)], "FR"), {}, "regulaer"],
    ["Privat in Frankreich nach dem Wechsel", bestellung([position(1200, 2000)], "FR"), { zielland: true }, "oss_ware"],
    ["Digital in Frankreich nach dem Wechsel", bestellung([position(1200, 2000, { versand: false })], "FR"), { zielland: true }, "oss_digital"],
    ["Kleinwalsertal mit eigenem Satz", bestellung([position(1190, 1900)], "AT", { rechnung: anschrift("AT", "6991") }), { zielland: true }, "oss_ware"],
    ["Monaco zählt zu Frankreich", bestellung([position(1200, 2000)], "MC"), { zielland: true }, "oss_ware"],
    ["Firma in der EU ohne Steuer", bestellung([position(1000, 0)], "FR", { ustId: "FR40303265045" }), {}, "ig_lieferung"],
    ["Firma in der EU, Leistung ohne Steuer", bestellung([position(1000, 0)], "FR", { ustId: "FR40303265045" }), { leistung: "digital" }, "reverse_charge"],
    ["Schweiz ohne Steuer", bestellung([position(1000, 0)], "CH"), {}, "ausfuhr"],
    ["Helgoland zählt zum Drittland", bestellung([position(1000, 0)], "DE", { rechnung: anschrift("DE", "27498") }), {}, "ausfuhr"],
    ["Kleinunternehmer", bestellung([position(1000, 0)]), { kleinunternehmer: true }, "kleinunternehmer"],
  ] as const)("%s", (_name, b, mehr, erwartet) => expect(urteil(b, mehr)).toBe(erwartet));

  it.each([
    [
      "Lieferung nach Österreich, Rechnung nach Deutschland",
      bestellung([position(1190, 1900)], "DE", { lieferung: anschrift("AT", "1010") }),
      { zielland: true },
      "Prüf die Steuersätze",
    ],
    ["Steuer des Ziellands ohne Wechsel", bestellung([position(1200, 2000)], "AT"), {}, "Trag zuerst den Wechsel"],
    ["fremder Satz im Inland", bestellung([position(1200, 2000)]), {}, "passt nicht zu DE"],
    ["teilweise ohne Steuer", bestellung([position(1190, 1900), position(500, 0)]), {}, "Ein Teil der Bestellung"],
    ["unklarer Satz", bestellung([position(1190, null)]), {}, "keinen eindeutigen Steuersatz"],
    ["privat in der EU ohne Steuer", bestellung([position(1000, 0)], "FR"), {}, "ohne USt-IdNr."],
    ["ohne Land", bestellung([position(1190, 1900)], ""), {}, "nennt kein Land"],
    [
      "Ware und Digitales ins Ausland",
      bestellung([position(1190, 1900, { versand: true }), position(1190, 1900, { versand: false })], "FR"),
      {},
      "verschiedenen Regeln",
    ],
    ["Kleinunternehmer mit Steuer", bestellung([position(1190, 1900)]), { kleinunternehmer: true }, "§ 14c"],
  ] as const)("gibt zurück: %s", (_name, b, mehr, grund) => expect(urteil(b, mehr)).toContain(grund));

  it("richtet sich bei Ware nach dem Lieferort, bei Digitalem nach dem Kunden", () => {
    const nachWien = { lieferung: anschrift("AT", "1010") };
    expect(urteil(bestellung([position(1200, 2000)], "DE", nachWien), { zielland: true })).toBe("oss_ware");
    expect(urteil(bestellung([position(1190, 1900, { versand: false })], "DE", nachWien), { zielland: true })).toBe("regulaer");
  });
});

it("erkennt Gebiete außerhalb der EU-Umsatzsteuer und die Art der Leistung", () => {
  expect([gebietVon({ land: "ES", plz: "35001" }), gebietVon({ land: "ES", plz: "28001" }), gebietVon({ land: "GB", plz: "" })]).toEqual([
    "drittland",
    "eu",
    "drittland",
  ]);
  expect(leistungVon(bestellung([position(100, 1900)]), "digital")).toBe("digital");
});

it("verteilt eine Erstattung anteilig, die Summe bleibt gleich", () => {
  const teile = anteilig(1001, [
    { satz: 1900, brutto: 1000 },
    { satz: 700, brutto: 2000 },
  ]);
  expect(teile).toEqual([
    { satz: 1900, brutto: 334 },
    { satz: 700, brutto: 667 },
  ]);
});
