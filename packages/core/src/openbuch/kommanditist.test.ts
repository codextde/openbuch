import { describe, expect, it } from "vitest";
import { type KommanditistenJahr, kommanditistenverluste } from "./kommanditist.ts";

const T = 1_000_00;
/** Beträge in Tausend Euro; Kapitalkonto am Ende aus Anfang, Einlagen, Entnahmen und Ergebnis */
const jahr = (
  year: number,
  v: { anfang: number; ergebnis?: number; einlagen?: number; entnahmen?: number; haft: number; geleistet: number; geleistetAnfang?: number },
  vorgabe?: KommanditistenJahr["vorgabe"],
): KommanditistenJahr => ({
  year,
  kapital: { anfang: v.anfang * T, ende: (v.anfang + (v.einlagen ?? 0) - (v.entnahmen ?? 0) + (v.ergebnis ?? 0)) * T },
  ergebnis: (v.ergebnis ?? 0) * T,
  einlagen: (v.einlagen ?? 0) * T,
  entnahmen: (v.entnahmen ?? 0) * T,
  festEntnahmen: 0,
  haftsumme: v.haft * T,
  geleistet: { anfang: (v.geleistetAnfang ?? v.geleistet) * T, ende: v.geleistet * T },
  vorgabe,
});

describe("Verluste eines Kommanditisten (§ 15a EStG), Beispiele aus H 15a EStH", () => {
  it("Beispiel 1: Verlust über das Kapital hinaus, Haftung nicht voll geleistet", () => {
    const [r] = kommanditistenverluste([jahr(1, { anfang: 110, ergebnis: -300, haft: 200, geleistet: 110 })]);
    expect(r).toMatchObject({ ausgleichsfaehig: 200 * T, davonHaftung: 90 * T, nichtAusgleichsfaehig: 100 * T, einkuenfte: -200 * T });
    expect(r?.haftung).toEqual({ haftsumme: 200 * T, geleistet: 110 * T, wiederaufgelebt: 0, offen: 90 * T });
  });

  it("Beispiel 2: spätere Einzahlung und Rückzahlung schaffen kein zweites Volumen", () => {
    const [erstes, zweites, drittes] = kommanditistenverluste([
      jahr(1, { anfang: 100, ergebnis: -250, haft: 200, geleistet: 100 }),
      jahr(2, { anfang: -150, ergebnis: -50, einlagen: 100, haft: 200, geleistet: 200, geleistetAnfang: 100 }),
      jahr(3, { anfang: -100, ergebnis: -40, entnahmen: 60, haft: 200, geleistet: 200 }),
    ]);
    expect(erstes).toMatchObject({ ausgleichsfaehig: 200 * T, davonHaftung: 100 * T, nichtAusgleichsfaehig: 50 * T });
    expect(zweites).toMatchObject({ ausgleichsfaehig: 0, nichtAusgleichsfaehig: 50 * T, haftung: { offen: 0 } });
    expect(drittes).toMatchObject({ ausgleichsfaehig: 0, nichtAusgleichsfaehig: 40 * T, einlageminderung: 0, haftung: { wiederaufgelebt: 60 * T } });
    expect(drittes?.verrechenbar.ende).toBe(140 * T);
  });

  it("Beispiel 3: Gewinn mit verrechenbarem Verlust, Entnahme lässt die Haftung aufleben", () => {
    const [erstes, zweites] = kommanditistenverluste([
      jahr(1, { anfang: 200, ergebnis: -220, haft: 200, geleistet: 200 }),
      jahr(2, { anfang: -20, ergebnis: 40, entnahmen: 60, haft: 200, geleistet: 200 }),
    ]);
    expect(erstes).toMatchObject({ ausgleichsfaehig: 200 * T, nichtAusgleichsfaehig: 20 * T });
    expect(zweites).toMatchObject({ verrechnet: 20 * T, einkuenfte: 20 * T, einlageminderung: 0, verrechenbar: { anfang: 20 * T, ende: 0 } });
    expect(zweites?.haftung).toMatchObject({ wiederaufgelebt: 60 * T, offen: 60 * T });
  });
});

describe("Zurechnung nach § 15a Abs. 3 EStG", () => {
  it("rechnet eine Entnahme über die Haftsumme hinaus als Gewinn zu und merkt sie als verrechenbar vor", () => {
    const [, zweites, drittes] = kommanditistenverluste([
      jahr(1, { anfang: 200, ergebnis: -200, haft: 50, geleistet: 200 }),
      jahr(2, { anfang: 0, entnahmen: 100, haft: 50, geleistet: 200 }),
      jahr(3, { anfang: -100, ergebnis: 80, haft: 50, geleistet: 200 }),
    ]);
    expect(zweites).toMatchObject({ einlageminderung: 50 * T, einkuenfte: 50 * T, verrechenbar: { anfang: 0, ende: 50 * T } });
    expect(drittes).toMatchObject({ verrechnet: 50 * T, einkuenfte: 30 * T, verrechenbar: { ende: 0 } });
  });

  it("begrenzt die Zurechnung auf ausgleichsfähige Verluste der zehn Vorjahre, gemindert um spätere Gewinne", () => {
    const ohneVerluste = kommanditistenverluste([jahr(1, { anfang: 0, entnahmen: 30, haft: 0, geleistet: 0 })]);
    expect(ohneVerluste[0]).toMatchObject({ einlageminderung: 0, einkuenfte: 0 });
    const mitGewinn = kommanditistenverluste([
      jahr(1, { anfang: 100, ergebnis: -100, haft: 0, geleistet: 100 }),
      jahr(2, { anfang: 0, ergebnis: 70, haft: 0, geleistet: 100 }),
      jahr(3, { anfang: 70, entnahmen: 170, haft: 0, geleistet: 100 }),
    ]);
    expect(mitGewinn[2]?.einlageminderung).toBe(30 * T);
    const zuAlt = kommanditistenverluste([
      jahr(1, { anfang: 100, ergebnis: -100, haft: 0, geleistet: 100 }),
      ...Array.from({ length: 10 }, (_, i) => jahr(i + 2, { anfang: 0, haft: 0, geleistet: 100 })),
      jahr(12, { anfang: 0, entnahmen: 50, haft: 0, geleistet: 100 }),
    ]);
    expect(zuAlt.at(-1)?.einlageminderung).toBe(0);
  });

  it("rechnet eine herabgesetzte Haftsumme zu, soweit wegen der Haftung Verluste ausgeglichen wurden", () => {
    const [, zweites] = kommanditistenverluste([
      jahr(1, { anfang: 100, ergebnis: -200, haft: 200, geleistet: 100 }),
      jahr(2, { anfang: -100, haft: 120, geleistet: 100 }),
    ]);
    expect(zweites).toMatchObject({ haftungsminderung: 80 * T, einlageminderung: 0, verrechenbar: { ende: 80 * T } });
  });

  it("geht vom Stand laut Bescheid aus, wenn er eingetragen ist", () => {
    const [r] = kommanditistenverluste([jahr(5, { anfang: -50, ergebnis: 60, haft: 100, geleistet: 100 }, { verrechenbar: 40 * T })]);
    expect(r).toMatchObject({ verrechnet: 40 * T, einkuenfte: 20 * T });
  });
});

it("lässt Verluste bis zum Kapital voll ausgleichen und verändert Gewinne ohne Vortrag nicht", () => {
  const [verlust, gewinn] = kommanditistenverluste([
    jahr(1, { anfang: 100, ergebnis: -60, haft: 100, geleistet: 100 }),
    jahr(2, { anfang: 40, ergebnis: 25, entnahmen: 10, haft: 100, geleistet: 100 }),
  ]);
  expect(verlust).toMatchObject({ ausgleichsfaehig: 60 * T, nichtAusgleichsfaehig: 0, einkuenfte: -60 * T });
  expect(gewinn).toMatchObject({ einkuenfte: 25 * T, haftung: { wiederaufgelebt: 10 * T, offen: 10 * T } });
});
