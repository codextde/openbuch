import { describe, expect, it } from "vitest";
import { type Lohnmonat, lohnZahlstaende, type Lohnumsatz, type Lohnzahlung, type LohnzahlungArt } from "./zahlstand.ts";

const zahlung = (art: LohnzahlungArt, betrag: number, seit: string | null = null): Lohnzahlung => ({ art, betrag, seit, verbucht: art === "bar" });
const monat = (m: number, soll: number, zahlungen: Lohnzahlung[] = [], person = "lena"): Lohnmonat => ({
  ...{ id: `${person}-${m}`, person, soll, zahlungen },
  zahltag: `2026-${String(m).padStart(2, "0")}-28`,
});
const umsatz = (tag: string, betrag: number, personen = ["lena"]): Lohnumsatz => ({ tag, betrag, personen });
const offen = (monate: Lohnmonat[], umsaetze: Lohnumsatz[] = []) => [...lohnZahlstaende(monate, umsaetze).values()].map((s) => s.offen);

describe("Zahlstand der Löhne", () => {
  it("zieht ab, was auf irgendeinem Weg gezahlt ist, und trennt, was nur in einer Datei steht", () => {
    const zahlungen = [zahlung("datei", 100), zahlung("auftrag", 200), zahlung("bar", 300), zahlung("vermerk", 400)];
    const [stand] = lohnZahlstaende([monat(3, 1500, zahlungen)], []).values();
    expect(stand).toMatchObject({ offen: 500, ohneDateien: 600, ueberzahlt: 0, verbucht: 300 });
    expect(stand!.gezahlt).toEqual({ datei: 100, auftrag: 200, bar: 300, vermerk: 400, abschlag: 0, umsatz: 0 });
    expect(lohnZahlstaende([monat(3, 900, zahlungen)], []).get("lena-3")).toMatchObject({ offen: 0, ohneDateien: 0, ueberzahlt: 100 });
  });

  it("zählt einen Umsatz nicht zusätzlich zu der Zahlung, die er zeigt", () => {
    const drei = [monat(3, 2433, [zahlung("datei", 2333, "2026-03-26")]), monat(4, 2333)];
    expect(offen(drei, [umsatz("2026-03-28", 2333)])).toEqual([100, 2333]);
    expect(lohnZahlstaende(drei, [umsatz("2026-03-28", 2333)]).get("lena-3")).toMatchObject({ ohneDateien: 100, verbucht: 2333 });
    // Vor der Datei abgegangen: eine andere Zahlung, hier der Rest
    expect(offen([monat(3, 2433, [zahlung("datei", 100, "2026-04-02")])], [umsatz("2026-03-28", 2333)])).toEqual([0]);
    // Vorab gezahlt und in der Abrechnung abgezogen
    expect(offen([monat(3, 2333, [zahlung("abschlag", 500)])], [umsatz("2026-03-15", 500)])).toEqual([1833]);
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
    const [maerz, april] = [...lohnZahlstaende(ueberzahlt, [umsatz("2026-05-04", -200)]).values()];
    expect([maerz!.ueberzahlt, april!.ueberzahlt, april!.offen]).toEqual([0, 0, 0]);
  });

  it("führt als überzahlt, was über alles Offene hinaus abging, und zahlt damit keinen anderen Monat", () => {
    const [maerz, april] = [...lohnZahlstaende([monat(3, 2133), monat(4, 2333)], [umsatz("2026-03-28", 2333)]).values()];
    expect([maerz!.ueberzahlt, april!.offen]).toEqual([200, 2333]);
    // Vor der Abrechnung überwiesen: Mit ihr gehört der Umsatz zu seinem Monat
    const vorab = [umsatz("2026-03-28", 500), umsatz("2026-04-28", 600)];
    expect(lohnZahlstaende([monat(3, 500)], vorab).get("lena-3")).toMatchObject({ offen: 0, ueberzahlt: 600 });
    expect(offen([monat(3, 500), monat(4, 600)], vorab)).toEqual([0, 0]);
  });

  it("ordnet auf einem gemeinsamen Konto nur zu, was eindeutig ist", () => {
    const paar = [monat(3, 500), monat(3, 700, [], "jens")];
    const beide = ["lena", "jens"];
    expect(offen(paar, [umsatz("2026-03-28", 700, beide), umsatz("2026-03-28", 500, beide)])).toEqual([0, 0]);
    expect(offen(paar, [umsatz("2026-03-28", 40, beide)])).toEqual([500, 700]);
    expect(offen(paar, [umsatz("2026-03-28", 500, ["fremd"])])).toEqual([500, 700]);
  });
});
