import { describe, expect, it } from "vitest";
import { addDays } from "../holidays.ts";
import { type Lohnmonat, lohnZahlstaende, type Lohnumsatz, type Lohnzahlung, type LohnzahlungArt } from "./zahlstand.ts";

const zahlung = (art: LohnzahlungArt, betrag: number, seit: string | null = null, mehr: Partial<Lohnzahlung> = {}): Lohnzahlung => ({
  ...{ art, betrag, seit, bis: seit && addDays(seit, 10), verbucht: art === "bar" },
  ...mehr,
});
const monat = (m: number, soll: number, zahlungen: Lohnzahlung[] = [], person = "lena"): Lohnmonat => ({
  ...{ id: `${person}-${m}`, person, soll, zahlungen },
  zahltag: `2026-${String(m).padStart(2, "0")}-28`,
});
const umsatz = (tag: string, betrag: number, personen = ["lena"]): Lohnumsatz => ({ tag, betrag, personen });
const stand = (monate: Lohnmonat[], umsaetze: Lohnumsatz[] = []) => [...lohnZahlstaende(monate, umsaetze).staende.values()];
const offen = (monate: Lohnmonat[], umsaetze: Lohnumsatz[] = []) => stand(monate, umsaetze).map((s) => s.offen);

describe("Zahlstand der Löhne", () => {
  it("zieht ab, was auf irgendeinem Weg gezahlt ist, und trennt, was nur in einer Datei steht", () => {
    const zahlungen = [zahlung("datei", 100), zahlung("auftrag", 200), zahlung("bar", 300), zahlung("vermerk", 400)];
    const [maerz] = stand([monat(3, 1500, zahlungen)]);
    expect(maerz).toMatchObject({ offen: 500, ohneDateien: 600, ueberzahlt: 0, verbucht: 300 });
    expect(maerz!.gezahlt).toEqual({ datei: 100, auftrag: 200, bar: 300, vermerk: 400, abschlag: 0, umsatz: 0 });
    expect(stand([monat(3, 900, zahlungen)])[0]).toMatchObject({ offen: 0, ohneDateien: 0, ueberzahlt: 100 });
  });

  it("zählt einen Umsatz nicht zusätzlich zu der Zahlung, die er zeigt", () => {
    const drei = [monat(3, 2433, [zahlung("datei", 2333, "2026-03-26")]), monat(4, 2333)];
    expect(offen(drei, [umsatz("2026-03-28", 2333)])).toEqual([100, 2333]);
    expect(stand(drei, [umsatz("2026-03-28", 2333)])[0]).toMatchObject({ ohneDateien: 100, verbucht: 2333 });
    // Vor der Datei abgegangen: eine andere Zahlung, hier der Rest
    expect(offen([monat(3, 2433, [zahlung("datei", 100, "2026-04-02")])], [umsatz("2026-03-28", 2333)])).toEqual([0]);
    // Vorab gezahlt und in der Abrechnung abgezogen
    expect(offen([monat(3, 2333, [zahlung("abschlag", 500, "2026-01-28")])], [umsatz("2026-01-30", 500)])).toEqual([1833]);
    expect(offen([monat(3, 2333, [zahlung("vermerk", 2333)]), monat(4, 2333)], [umsatz("2026-03-27", 2333)])).toEqual([0, 2333]);
  });

  it("gibt einen Umsatz dem Monat mit dem genauen Betrag, sonst dem nächsten Zahltag", () => {
    const monate = [monat(3, 500), monat(4, 500), monat(5, 700)];
    expect(offen(monate, [umsatz("2026-04-28", 500)])).toEqual([500, 0, 700]);
    // Der März kommt zu spät: Erst der April, dann der März
    expect(offen(monate, [umsatz("2026-04-20", 500), umsatz("2026-04-28", 500)])).toEqual([0, 0, 700]);
    // Mehr als der April: Der Rest gilt dem März
    expect(offen(monate, [umsatz("2026-04-29", 700)])).toEqual([300, 0, 700]);
    expect(offen(monate, [umsatz("2026-04-28", 40)])).toEqual([500, 460, 700]);
    // Länger als zwei Wochen vor dem Zahltag ist es nicht der Lohn dieses Monats
    expect(offen([monat(5, 700)], [umsatz("2026-05-10", 700)])).toEqual([700]);
  });

  it("öffnet den Monat wieder, wenn das Geld zurückkommt, und verrechnet eine Rückzahlung", () => {
    const zurueck = [monat(3, 500, [zahlung("auftrag", 500, "2026-03-26")])];
    expect(offen(zurueck, [umsatz("2026-04-02", -500)])).toEqual([500]);
    const ueberzahlt = [monat(3, 2133, [zahlung("vermerk", 2333)]), monat(4, 2333, [zahlung("auftrag", 2333, "2026-04-27")])];
    const [maerz, april] = stand(ueberzahlt, [umsatz("2026-05-04", -200)]);
    expect([maerz!.ueberzahlt, april!.ueberzahlt, april!.offen]).toEqual([0, 0, 0]);
  });

  it("führt als überzahlt, was über alles Offene hinaus abging, und zahlt damit keinen anderen Monat", () => {
    const [maerz, april] = stand([monat(3, 2133), monat(4, 2333)], [umsatz("2026-03-28", 2333)]);
    expect([maerz!.ueberzahlt, april!.offen]).toEqual([200, 2333]);
    // Vor der Abrechnung überwiesen: Mit ihr gehört der Umsatz zu seinem Monat
    const vorab = [umsatz("2026-03-28", 500), umsatz("2026-04-28", 600)];
    expect(stand([monat(3, 500)], vorab)[0]).toMatchObject({ offen: 0, ueberzahlt: 600 });
    expect(offen([monat(3, 500), monat(4, 600)], vorab)).toEqual([0, 0]);
  });

  it("ordnet auf einem gemeinsamen Konto nur zu, was eindeutig ist", () => {
    const paar = [monat(3, 500), monat(3, 700, [], "jens")];
    const beide = ["lena", "jens"];
    expect(offen(paar, [umsatz("2026-03-28", 700, beide), umsatz("2026-03-28", 500, beide)])).toEqual([0, 0]);
    expect(offen(paar, [umsatz("2026-03-28", 40, beide)])).toEqual([500, 700]);
    expect(offen(paar, [umsatz("2026-03-28", 500, ["fremd"])])).toEqual([500, 700]);
    // Ist nichts mehr offen, hat die Person zu viel bekommen, egal unter welcher Beschäftigung
    const wieder = lohnZahlstaende([monat(3, 500), monat(4, 700, [], "jens")], [umsatz("2026-03-28", 500, beide), umsatz("2026-04-28", 740, beide)]);
    expect([wieder.staende.get("jens-4")!.ueberzahlt, wieder.ueberzahlt]).toEqual([40, 40]);
  });

  it("gibt einen Vorschuss seinem Monat, auch wenn er lange vor dem Zahltag abging und ein anderer Monat gleich hoch offen ist", () => {
    const abschlag = zahlung("abschlag", 500, "2026-02-25", { bis: "2026-05-13" });
    const monate = [monat(3, 500), monat(4, 2333, [abschlag])];
    expect(offen(monate, [umsatz("2026-04-02", 500)])).toEqual([500, 1833]);
    expect(offen(monate, [umsatz("2026-04-02", 500), umsatz("2026-04-08", 500)])).toEqual([0, 1833]);
    // Ein Vermerk aus dem März, den nie ein Umsatz zeigt, nimmt dem April nicht seine Zahlung
    expect(offen([monat(3, 500, [zahlung("vermerk", 500)]), monat(4, 500)], [umsatz("2026-04-28", 500)])).toEqual([0, 0]);
  });

  it("folgt der Referenz statt Konto, Betrag und Tag", () => {
    const refs = (...r: number[]) => ({ refs: r.map((m) => ({ ref: `HABEN-${m}`, monat: `lena-${m}` })) });
    const datei = (m: number, betrag: number) => zahlung("datei", betrag, "2026-03-26", { ref: `HABEN-${m}` });
    const monate = [monat(3, 500, [datei(3, 500)]), monat(4, 700, [datei(4, 700)])];
    const weg = { ...umsatz("2026-03-28", 500, []), ...refs(3) };
    expect(stand(monate, [weg]).map((s) => s.verbucht)).toEqual([500, 0]);
    // Zweimal hochgeladen, zweimal abgegangen
    expect(lohnZahlstaende(monate, [weg, weg]).ueberzahlt).toBe(500);
    expect(stand(monate, [{ ...umsatz("2026-03-28", 1200, []), ...refs(3, 4) }]).map((s) => s.verbucht)).toEqual([500, 700]);
    // Zurückgekommen: Der Monat ist wieder offen, auch wenn die Bank die Datei in einer Summe bucht
    const zurueck = { ...umsatz("2026-04-02", -500, []), ...refs(3) };
    expect(offen(monate, [weg, zurueck])).toEqual([500, 0]);
    expect(offen(monate, [umsatz("2026-03-28", 1200, []), zurueck])).toEqual([500, 0]);
    // Vorher hatte die Person schon zurückgezahlt, was nach der Korrektur zu viel war
    expect(offen([monat(3, 490, [datei(3, 500)])], [weg, umsatz("2026-04-01", -10), zurueck])).toEqual([500]);
    const nochmal = [monat(3, 500, [datei(3, 500), zahlung("datei", 500, "2026-04-03")])];
    expect(stand(nochmal, [zurueck])[0]).toMatchObject({ offen: 0, ohneDateien: 500 });
  });

  it("erkennt eine Datei, die in einer Summe abging, und fragt bei allem, was zu niemandem passt", () => {
    const in1 = (betrag: number) => zahlung("datei", betrag, "2026-03-26", { sammler: "1" });
    const zwei = [monat(3, 500, [in1(500)]), monat(3, 700, [in1(700)], "jens")];
    expect(stand(zwei, [umsatz("2026-03-28", 1200, [])]).map((s) => [s.verbucht, s.unklar])).toEqual([
      [500, null],
      [700, null],
    ]);

    const paar = [monat(3, 500), monat(3, 500, [], "jens"), monat(5, 800)];
    const eine = umsatz("2026-03-28", 500, []);
    const unklar = { betrag: 500, tag: "2026-03-28" };
    expect(stand(paar, [eine]).map((s) => [s.offen, s.unklar])).toEqual([
      [500, unklar],
      [500, unklar],
      [800, null],
    ]);
    expect(offen(paar, [eine, eine])).toEqual([0, 0, 800]);
    expect(offen(paar, [umsatz("2026-05-28", 800, [])])).toEqual([500, 500, 0]);
    // Auf einem gemeinsamen Konto fragt es nur bei denen, die es sein können
    expect(stand([...paar, monat(3, 900, [], "ida")], [umsatz("2026-03-28", 40, ["lena", "jens"])]).map((s) => s.unklar !== null)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("zählt als überzahlt nur, was die Buchhaltung kennt, und nichts, was schon zurück ist", () => {
    // Dieselbe Datei zweimal erzeugt
    const doppelt = [monat(3, 500, [zahlung("datei", 500, "2026-03-26"), zahlung("datei", 500, "2026-03-27")])];
    expect(lohnZahlstaende(doppelt, [umsatz("2026-03-28", 500)]).ueberzahlt).toBe(0);
    const zuViel = [monat(3, 500, [zahlung("bar", 700)]), monat(3, 500, [zahlung("bar", 800)], "jens")];
    expect(lohnZahlstaende(zuViel, []).ueberzahlt).toBe(500);
    // Ohne Konto gilt eine Rückzahlung dem, der genau so viel zu viel hat, sonst mindert sie nur die Summe
    expect(lohnZahlstaende(zuViel, [umsatz("2026-04-02", -300, [])]).staende.get("jens-3")!.ueberzahlt).toBe(0);
    const teilweise = lohnZahlstaende(zuViel, [umsatz("2026-04-02", -50, [])]);
    expect([teilweise.ueberzahlt, teilweise.staende.get("jens-3")!.ueberzahlt]).toEqual([450, 300]);
  });
});
