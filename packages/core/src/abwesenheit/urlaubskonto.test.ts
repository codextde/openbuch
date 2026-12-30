import { describe, expect, it } from "vitest";
import { publicHolidays } from "../holidays.ts";
import type { Abwesenheit } from "./arten.ts";
import { urlaubsanspruch, urlaubskonto, type UrlaubskontoEingabe, volleMonate } from "./urlaubskonto.ts";

const VOLLZEIT = [800, 800, 800, 800, 800, 0, 0];
const abwesend = (id: string, art: Abwesenheit["art"], von: string, bis: string, weiteres: Partial<Abwesenheit> = {}): Abwesenheit => ({
  id,
  art,
  von,
  bis,
  halbErster: false,
  halbLetzter: false,
  bescheinigungAb: null,
  folgtAuf: null,
  arbeitet: false,
  ...weiteres,
});
const person = (weiteres: Partial<UrlaubskontoEingabe> = {}): UrlaubskontoEingabe => ({
  eintritt: "2020-01-01",
  austritt: null,
  fassungen: [{ gueltigAb: "2020-01-01", urlaubstage: 300, arbeitszeit: VOLLZEIT }],
  abwesenheiten: [],
  buchungen: [],
  verfall: "maerz",
  feiertage: (jahr) => publicHolidays(jahr, "HB"),
  abJahr: 2026,
  ...weiteres,
});
const hinweis = (jahr: number) => ({ jahr, art: "hinweis", tage: 0, datum: `${jahr}-06-01` }) as const;

describe("Urlaubsanspruch", () => {
  const anspruch = (eintritt: string, austritt: string | null, urlaubstage: number | null = 300, jahr = 2026) =>
    urlaubsanspruch({ eintritt, austritt, fassungen: [{ gueltigAb: eintritt, urlaubstage, arbeitszeit: VOLLZEIT }] }, jahr);

  it("zählt volle Monate des Arbeitsverhältnisses, nicht des Kalenders", () => {
    expect(volleMonate("2026-03-15", "2026-05-14")).toBe(2);
    expect(volleMonate("2026-03-15", "2026-05-13")).toBe(1);
    expect(volleMonate("2026-01-01", "2026-12-31")).toBe(12);
  });

  it("zwölftelt bei Eintritt und Austritt, aber nicht unter den gesetzlichen Urlaub nach der Wartezeit", () => {
    // Eintritt 1. April: 9/12 von 30 sind 22,5, aufgerundet 23; gesetzlich nach sechs Monaten voll 20
    expect(anspruch("2026-04-01", null)).toEqual({ anspruch: 230, gesetzlich: 200 });
    // Eintritt 1. Juni: 7/12 von 30 sind 17,5; der volle gesetzliche Urlaub geht vor
    expect(anspruch("2026-06-01", null)).toEqual({ anspruch: 200, gesetzlich: 200 });
    // Eintritt 1. Juli: Die Wartezeit endet erst mit dem Jahr (BAG 9 AZR 179/15), 6/12 von 20 sind 10
    expect(anspruch("2026-07-01", null)).toEqual({ anspruch: 150, gesetzlich: 100 });
    // Austritt in der ersten Hälfte: Zwölftel; danach der volle gesetzliche Urlaub
    expect(anspruch("2020-01-01", "2026-06-30")).toEqual({ anspruch: 150, gesetzlich: 100 });
    expect(anspruch("2020-01-01", "2026-07-31")).toEqual({ anspruch: 200, gesetzlich: 200 });
  });

  it("lässt kleine Bruchteile stehen und nimmt ohne Angabe den Mindesturlaub", () => {
    // 5 von 12 Monaten: 28 Tage im Jahr sind 11,67, aufgerundet 12; 25 sind 10,42 und bleiben
    expect(anspruch("2026-08-01", null, 280).anspruch).toBe(120);
    expect(anspruch("2026-08-01", null, 250).anspruch).toBe(104);
    expect(anspruch("2020-01-01", null, null)).toEqual({ anspruch: 200, gesetzlich: 200 });
  });

  it("rechnet jeden Monat mit seinen Arbeitstagen", () => {
    const e = {
      eintritt: "2020-01-01",
      austritt: null,
      fassungen: [
        { gueltigAb: "2020-01-01", urlaubstage: 300, arbeitszeit: VOLLZEIT },
        { gueltigAb: "2026-07-01", urlaubstage: 180, arbeitszeit: [800, 800, 800, 0, 0, 0, 0] },
      ],
    };
    expect(urlaubsanspruch(e, 2026)).toEqual({ anspruch: 240, gesetzlich: 160 });
  });
});

describe("Urlaubskonto", () => {
  it("zählt nur Arbeitstage ohne Feiertag und ohne Krankheit mit Attest", () => {
    // 30. März bis 10. April 2026: zehn Arbeitstage, davon Karfreitag und Ostermontag frei; am 9. und 10. krank mit Attest
    const e = person({
      abwesenheiten: [
        abwesend("u", "urlaub", "2026-03-30", "2026-04-10"),
        abwesend("k", "krank", "2026-04-08", "2026-04-10", { bescheinigungAb: "2026-04-09" }),
      ],
    });
    expect(urlaubskonto(e, "2026-04-30")).toEqual([expect.objectContaining({ anspruch: 300, genommen: 60, geplant: 0, rest: 240 })]);
    expect(urlaubskonto(e, "2026-03-31")[0]).toMatchObject({ genommen: 20, geplant: 40, rest: 280 });
  });

  it("zählt halbe Tage", () => {
    const e = person({ abwesenheiten: [abwesend("u", "urlaub", "2026-06-01", "2026-06-03", { halbErster: true, halbLetzter: true })] });
    expect(urlaubskonto(e, "2026-06-30")[0]).toMatchObject({ genommen: 20 });
  });

  it("lässt Resturlaub nur nach einem Hinweis verfallen und nimmt ihn zuerst", () => {
    const abwesenheiten = [abwesend("u", "urlaub", "2027-02-01", "2027-02-05")];
    const bestand = { jahr: 2026, art: "anfangsbestand", tage: 40, datum: "2026-01-01" } as const;
    const ohne = urlaubskonto(person({ abwesenheiten, buchungen: [bestand] }), "2027-04-30");
    expect(ohne[0]).toMatchObject({ uebertrag: 40, rest: 340 });
    expect(ohne[1]).toMatchObject({ uebertrag: 340, verfallen: 0, rest: 590 });
    const mit = urlaubskonto(person({ abwesenheiten, buchungen: [bestand, hinweis(2026)] }), "2027-04-30");
    // Der Hinweis 2026 nennt auch den alten Rest; fünf Tage sind vor dem 31. März genommen
    expect(mit[1]).toMatchObject({ uebertrag: 340, genommen: 50, verfallen: 290, rest: 300 });
    expect(urlaubskonto(person({ abwesenheiten, buchungen: [bestand, hinweis(2026)] }), "2027-03-01")[1]).toMatchObject({
      verfallen: 0,
      verfaellt: [{ am: "2027-03-31", tage: 290 }],
    });
    expect(urlaubskonto(person({ verfall: "nie", buchungen: [hinweis(2026)] }), "2027-04-30")[1]).toMatchObject({ uebertrag: 300, verfallen: 0 });
  });

  it("verschiebt den Verfall, wenn die Person am Stichtag krank ist", () => {
    const e = person({ buchungen: [hinweis(2026)], abwesenheiten: [abwesend("k", "krank", "2027-03-01", "2027-04-20")] });
    expect(urlaubskonto(e, "2027-12-31")[1]).toMatchObject({ verfallen: 0, rest: 600 });
    expect(urlaubskonto(e, "2028-12-31")[2]).toMatchObject({ verfallen: 300 });
  });

  it("behält Resturlaub über Mutterschutz und Elternzeit bis zum Ende des Jahres danach (§ 24 MuSchG, § 17 Abs. 2 BEEG)", () => {
    const zeiten = [abwesend("m", "mutterschutz", "2026-11-02", "2027-02-10"), abwesend("e", "elternzeit", "2027-02-11", "2028-05-31")];
    const e = person({ buchungen: [hinweis(2026)], abwesenheiten: zeiten });
    expect(urlaubskonto(e, "2027-04-30")[1]).toMatchObject({ uebertrag: 300, verfallen: 0 });
    expect(urlaubskonto(e, "2029-12-31", 2030).slice(3)).toMatchObject([{ jahr: 2029, verfallen: 300 }, { jahr: 2030 }]);
    // Offene Elternzeit: Der Urlaub bleibt; erst nach dem Verfall begonnen: Sie ändert nichts mehr
    const offen = [zeiten[0]!, { ...zeiten[1]!, bis: null }];
    expect(urlaubskonto({ ...e, abwesenheiten: offen }, "2035-12-31").every((z) => z.verfallen === 0)).toBe(true);
    const danach = [abwesend("e", "elternzeit", "2027-04-01", "2028-05-31")];
    expect(urlaubskonto({ ...e, abwesenheiten: danach }, "2027-04-30")[1]).toMatchObject({ verfallen: 300 });
    // Wer in der Elternzeit arbeitet, kann Urlaub nehmen
    const teilzeit = [abwesend("e", "elternzeit", "2027-02-11", "2028-05-31", { arbeitet: true })];
    expect(urlaubskonto({ ...e, abwesenheiten: teilzeit }, "2027-04-30")[1]).toMatchObject({ verfallen: 300 });
  });

  it("lässt den Urlaub eines ganz kranken Jahres nach 15 Monaten auch ohne Hinweis verfallen (BAG 9 AZR 245/19)", () => {
    const krank = [abwesend("a", "krank", "2026-05-04", "2026-12-31"), { ...abwesend("b", "krank_ohne_lohn", "2027-01-01", ""), bis: null }];
    const ohne = urlaubskonto(person({ abwesenheiten: krank }), "2029-06-30");
    // 2026 hat die Person gearbeitet: Ohne Hinweis bleibt dieser Urlaub, der von 2027 verfällt am 31. März 2029
    expect(ohne.map((z) => z.verfallen)).toEqual([0, 0, 0, 300]);
    const mit = urlaubskonto(person({ abwesenheiten: krank, buchungen: [hinweis(2026)] }), "2029-06-30");
    expect(mit.map((z) => z.verfallen)).toEqual([0, 0, 300, 300]);
    // Wieder gesund vor dem Stichtag: Dann hätte ein Hinweis geholfen
    const gesund = [krank[0]!, { ...krank[1]!, bis: "2029-03-30" }];
    expect(urlaubskonto(person({ abwesenheiten: gesund }), "2029-06-30").every((z) => z.verfallen === 0)).toBe(true);
    expect(urlaubskonto(person({ abwesenheiten: krank, verfall: "nie" }), "2029-06-30").every((z) => z.verfallen === 0)).toBe(true);
  });

  it("nimmt einen eingetragenen Resturlaub statt des gerechneten, nicht dazu", () => {
    const bestand = (jahr: number, tage: number) => ({ jahr, art: "anfangsbestand", tage, datum: `${jahr}-01-10` }) as const;
    const genommen = [abwesend("u", "urlaub", "2026-06-01", "2026-07-10")];
    const konto = (buchungen: UrlaubskontoEingabe["buchungen"]) =>
      urlaubskonto(person({ abwesenheiten: genommen, buchungen }), "2027-02-01").map((z) => z.uebertrag);
    // 5 + 30 Tage, 30 genommen: 5 bleiben
    expect(konto([bestand(2026, 50)])).toEqual([50, 50]);
    expect(konto([bestand(2026, 50), bestand(2027, 50)])).toEqual([50, 50]);
    expect(konto([bestand(2026, 50), bestand(2027, 80)])).toEqual([50, 80]);
  });

  it("führt Vorgriff, Korrektur und Auszahlung", () => {
    const e = person({
      austritt: "2026-03-31",
      abwesenheiten: [abwesend("u", "urlaub", "2026-01-05", "2026-01-09")],
      buchungen: [
        { jahr: 2026, art: "korrektur", tage: 10, datum: "2026-01-01" },
        { jahr: 2026, art: "auszahlung", tage: 40, datum: "2026-03-31" },
      ],
    });
    // 3/12 von 30 sind 7,5, aufgerundet 8
    expect(urlaubskonto(e, "2026-03-31")[0]).toMatchObject({ anspruch: 80, korrektur: 10, genommen: 50, ausgezahlt: 40, rest: 0 });
    const vorgriff = person({ austritt: "2026-01-31", abwesenheiten: [abwesend("u", "urlaub", "2026-01-05", "2026-01-09")] });
    expect(urlaubskonto(vorgriff, "2026-01-31")[0]).toMatchObject({ anspruch: 30, rest: -20 });
  });
});
