import { describe, expect, it } from "vitest";
import { type HilfeSeite, hilfeGruppe, nenntSeite } from "./suche.ts";
import { hilfeAdresse, hilfeSeiteZu } from "./ziele.ts";

const SEITEN: HilfeSeite[] = [
  { seite: "index", titel: "Hilfe", worum: "Anleitung für OpenBuch", abschnitte: [] },
  { seite: "kontakte-verlauf", titel: "Verlauf am Kontakt", worum: "Was zu einem Kontakt passiert ist, auch Mahnungen.", abschnitte: [] },
  {
    seite: "rechnungen-korrigieren",
    titel: "Rechnung stornieren und korrigieren",
    worum: "Festgeschriebene Rechnungen berichtigen.",
    abschnitte: [
      ["stornieren", "Stornieren"],
      ["rechnung-ersetzen", "Rechnung ersetzen"],
    ],
  },
  {
    seite: "rechnungen-mahnen",
    titel: "Mahnen",
    worum: "Überfällige Rechnungen anmahnen.",
    abschnitte: [
      ["wer-überfällig-ist", "Wer überfällig ist"],
      ["gebühren-und-zinsen-buchen", "Gebühren und Zinsen buchen"],
    ],
  },
];
const API: HilfeSeite = { seite: "api-mahnen", titel: "Mahnen über die API", worum: "", abschnitte: [] };
const titel = (eingabe: string) => hilfeGruppe(SEITEN, eingabe)?.items.map((item) => item.title);

describe("Hilfe in der Schnellsuche", () => {
  it("findet eine Seite über ihren Titel und ihre Abschnitte, höchstens zwei Treffer je Seite", () => {
    expect(titel("storn")).toEqual(["Rechnung stornieren und korrigieren", "Stornieren"]);
    expect(titel("mahn")).toEqual(["Mahnen", "Verlauf am Kontakt"]);
  });

  it("liest eine ganze Frage und Wörter ohne Umlaut", () => {
    expect(titel("Wie storniere ich eine Rechnung?")).toEqual(["Rechnung stornieren und korrigieren", "Stornieren"]);
    expect(titel("Wie verschicke ich eine Mahnung?")).toEqual(["Verlauf am Kontakt"]);
    expect(titel("Mahnung verschicken")).toBeUndefined();
    expect(titel("gebuhren mahnen")).toEqual(["Gebühren und Zinsen buchen"]);
  });

  it("stellt Seiten für Server und Schnittstellen nach hinten", () => {
    expect(hilfeGruppe([API, ...SEITEN], "mahnen")?.items.map((item) => item.title)).toEqual(["Mahnen", "Mahnen über die API"]);
  });

  it("findet die Startseite über „Hilfe“ und nichts bei einem einzelnen Zeichen oder ohne Treffer", () => {
    expect(titel("hilfe")).toEqual(["Hilfe"]);
    expect(hilfeGruppe(SEITEN, "m")).toBeNull();
    expect(hilfeGruppe(SEITEN, "?!")).toBeNull();
    expect(hilfeGruppe(SEITEN, "Raumschiff")).toBeNull();
  });

  it("öffnet den Abschnitt in einem neuen Tab und nennt seine Seite", () => {
    expect(hilfeGruppe(SEITEN, "zinsen")?.items).toMatchObject([
      { meta: "Mahnen", page: { to: "/hilfe/rechnungen-mahnen.html#gebühren-und-zinsen-buchen", externalTarget: "_blank" } },
    ]);
  });
});

it("erkennt den Namen einer Seite, auch angefangen, aber keine Frage dazu", () => {
  const seiten = [{ label: "Übersicht" }, { label: "Kundenportal" }];
  // „Artikel“ steht nicht in der Liste, etwa weil der Bereich ausgeblendet ist
  expect(["Kundenportal", "kundenp", "uber", "Artikel"].map((eingabe) => nenntSeite(seiten, eingabe))).toEqual([true, true, true, true]);
  expect(["Kontakte zusammenführen", "Mahnung"].map((eingabe) => nenntSeite(seiten, eingabe))).toEqual([false, false]);
});

describe("Hilfe zur offenen Seite", () => {
  it.each([
    ["/", undefined, "uebersicht-karten"],
    ["/rechnungen", undefined, "rechnungen-liste"],
    ["/rechnungen/neu", undefined, "rechnungen"],
    ["/rechnungen/018f3c5e-0000-7000-8000-000000000000", undefined, "rechnungen"],
    ["/rechnungen/018f3c5e-0000-7000-8000-000000000000/raten", undefined, "rechnungen-raten#ratenzahlung"],
    ["/bank/verbinden/stripe", undefined, "bank-zahlungsdienstleister"],
    ["/umsatzsteuer/2027-Q1", undefined, "umsatzsteuer-abgeben"],
    ["/umsatzsteuer/oss/2027-Q1", undefined, "one-stop-shop"],
    ["/einstellungen", undefined, "einrichtung-firmendaten"],
    ["/einstellungen", "elster", "einrichtung-elster"],
    ["/einstellungen/protokoll", undefined, "aenderungsprotokoll"],
    ["/gibt-es-nicht", undefined, undefined],
  ])("%s %s → %s", (pfad, bereich, seite) => expect(hilfeSeiteZu(pfad, bereich)).toBe(seite));

  it("schreibt Adressen mit Endung, die Startseite als Ordner", () => {
    expect(hilfeAdresse("index")).toBe("/hilfe/");
    expect(hilfeAdresse("kasse-laden#tageseinnahme-eintragen")).toBe("/hilfe/kasse-laden.html#tageseinnahme-eintragen");
  });
});
