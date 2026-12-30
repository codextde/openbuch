import { describe, expect, it } from "vitest";
import { type KommanditistenJahr, kommanditistenverluste } from "./kommanditist.ts";

const T = 1_000_00;
/** Beträge in Tausend Euro; Kapitalkonto am Ende aus Anfang, Einlagen, Entnahmen und Ergebnis. `geleistet` zählt im ersten Jahr. */
const jahr = (
  year: number,
  v: { anfang: number; ergebnis?: number; einlagen?: number; entnahmen?: number; haft: number; geleistet?: number; ergaenzung?: number },
  vorgabe?: KommanditistenJahr["vorgabe"],
): KommanditistenJahr => ({
  year,
  kapital: { anfang: v.anfang * T, ende: (v.anfang + (v.einlagen ?? 0) - (v.entnahmen ?? 0) + (v.ergebnis ?? 0)) * T },
  kapitalanteil: (v.anfang + (v.einlagen ?? 0) - (v.entnahmen ?? 0) + (v.ergebnis ?? 0) - (v.ergaenzung ?? 0)) * T,
  ergebnis: (v.ergebnis ?? 0) * T,
  einlagen: (v.einlagen ?? 0) * T,
  entnahmen: (v.entnahmen ?? 0) * T,
  haftsumme: v.haft * T,
  geleistet: { anfang: (v.geleistet ?? 0) * T, zugang: (v.einlagen ?? 0) * T },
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
      jahr(2, { anfang: -150, ergebnis: -50, einlagen: 100, haft: 200 }),
      jahr(3, { anfang: -100, ergebnis: -40, entnahmen: 60, haft: 200 }),
    ]);
    expect(erstes).toMatchObject({ ausgleichsfaehig: 200 * T, davonHaftung: 100 * T, nichtAusgleichsfaehig: 50 * T });
    expect(zweites).toMatchObject({ ausgleichsfaehig: 0, nichtAusgleichsfaehig: 50 * T, haftung: { offen: 0 } });
    expect(drittes).toMatchObject({ ausgleichsfaehig: 0, nichtAusgleichsfaehig: 40 * T, einlageminderung: 0, haftung: { wiederaufgelebt: 60 * T } });
    expect(drittes?.verrechenbar.ende).toBe(140 * T);
  });

  it("Beispiel 3: Gewinn mit verrechenbarem Verlust, Entnahme lässt die Haftung aufleben", () => {
    const [erstes, zweites] = kommanditistenverluste([
      jahr(1, { anfang: 200, ergebnis: -220, haft: 200, geleistet: 200 }),
      jahr(2, { anfang: -20, ergebnis: 40, entnahmen: 60, haft: 200 }),
    ]);
    expect(erstes).toMatchObject({ ausgleichsfaehig: 200 * T, nichtAusgleichsfaehig: 20 * T });
    expect(zweites).toMatchObject({ verrechnet: 20 * T, einkuenfte: 20 * T, einlageminderung: 0, verrechenbar: { anfang: 20 * T, ende: 0 } });
    expect(zweites?.haftung).toMatchObject({ wiederaufgelebt: 60 * T, offen: 60 * T });
  });
});

describe("Offene Haftung entlastet nur einmal (R 15a Abs. 3 Satz 7 bis 9 EStR)", () => {
  it("lässt einen Verlust nicht ausgleichen, wenn die wieder aufgelebte Haftung schon eine Zurechnung verhindert hat", () => {
    // 100 gezahlt und eingetragen, Verlust 150; Umbuchung von 40 auf das Verrechnungskonto; Verlust 100
    const [erstes, zweites, drittes] = kommanditistenverluste([
      jahr(2026, { anfang: 0, einlagen: 100, ergebnis: -150, haft: 100 }),
      jahr(2027, { anfang: -50, entnahmen: 40, haft: 100 }),
      jahr(2028, { anfang: -90, ergebnis: -100, haft: 100 }),
    ]);
    expect(erstes).toMatchObject({ ausgleichsfaehig: 100 * T, nichtAusgleichsfaehig: 50 * T, haftung: { geleistet: 100 * T, offen: 0 } });
    expect(zweites).toMatchObject({ einlageminderung: 0, haftung: { geleistet: 100 * T, wiederaufgelebt: 40 * T, offen: 40 * T } });
    expect(drittes).toMatchObject({ ausgleichsfaehig: 0, nichtAusgleichsfaehig: 100 * T, haftung: { wiederaufgelebt: 40 * T, offen: 40 * T } });
    expect(drittes?.verrechenbar.ende).toBe(150 * T);
  });

  it("rechnet eine Entnahme nicht zu, soweit schon Haftung besteht (BFH IV R 11/22), und belegt sie damit", () => {
    const [, zweites, drittes] = kommanditistenverluste([
      jahr(1, { anfang: 0, einlagen: 100, haft: 150 }),
      jahr(2, { anfang: 100, ergebnis: -100, entnahmen: 70, haft: 150 }),
      jahr(3, { anfang: -70, ergebnis: -90, haft: 150 }),
    ]);
    // 50 offen und 70 aufgelebt: 120, davon 70 durch die Entnahme belegt
    expect(zweites).toMatchObject({ ausgleichsfaehig: 100 * T, einlageminderung: 0, haftung: { offen: 120 * T } });
    expect(drittes).toMatchObject({ davonHaftung: 50 * T, nichtAusgleichsfaehig: 40 * T });
  });

  it("OFD Frankfurt 22.3.2002, Tz. 2.2: 500 Haftsumme, 200 gezahlt; die Entnahmen erhöhen auch die Haftung", () => {
    const r = kommanditistenverluste([
      jahr(1, { anfang: 200, ergebnis: -180, haft: 500, geleistet: 200 }),
      jahr(2, { anfang: 20, ergebnis: -50, haft: 500 }),
      jahr(3, { anfang: -30, entnahmen: 80, haft: 500 }),
      jahr(4, { anfang: -110, ergebnis: -310, haft: 500 }),
      jahr(5, { anfang: -420, entnahmen: 40, haft: 500 }),
    ]);
    expect(r.map((j) => j.haftung.offen / T)).toEqual([300, 300, 380, 380, 420]);
    expect(r[2]).toMatchObject({ einlageminderung: 0, verrechenbar: { ende: 0 } });
    expect(r[3]).toMatchObject({ davonHaftung: 270 * T, nichtAusgleichsfaehig: 40 * T });
    expect(r[4]).toMatchObject({ einlageminderung: 0, verrechenbar: { ende: 40 * T } });
  });

  it("macht die Haftung mit Gewinnen, die das Kapitalkonto auffüllen, wieder frei (Herrmann/Heuer/Raupach, Anm. 113)", () => {
    const r = kommanditistenverluste([
      jahr(1, { anfang: 50, ergebnis: -100, haft: 100, geleistet: 50 }),
      jahr(2, { anfang: -50, ergebnis: 25, haft: 100 }),
      jahr(3, { anfang: -25, ergebnis: -50, haft: 100 }),
    ]);
    expect(r[1]).toMatchObject({ einkuenfte: 25 * T, verrechnet: 0 });
    expect(r[2]).toMatchObject({ davonHaftung: 25 * T, nichtAusgleichsfaehig: 25 * T });
    // Wer es strenger sieht, trägt die genutzte Haftung ein; sie bleibt dann in allen Folgejahren belegt
    const [streng, danach] = kommanditistenverluste([
      jahr(3, { anfang: -25, ergebnis: -20, haft: 100, geleistet: 50 }, { haftungGenutzt: 50 * T }),
      jahr(4, { anfang: -45, ergebnis: -10, haft: 100 }),
    ]);
    expect([streng?.ausgleichsfaehig, danach?.ausgleichsfaehig]).toEqual([0, 0]);
  });

  it("bleibt über viele Verläufe dabei: ausgeglichene Verluste nie höher als Einlagen minus Entnahmen plus offene Haftung", () => {
    // let: einfacher Zufallsgenerator mit festem Start, damit jeder Lauf dieselben Verläufe prüft
    let zahl = 7;
    // let: wie viele Jahre die Prüfung wirklich erreicht
    let geprueft = 0;
    const zufall = (bis: number) => {
      zahl = (zahl * 48_271) % 2_147_483_647;
      return zahl % bis;
    };
    for (const _ of Array.from({ length: 3_000 })) {
      // let: Kapital und Haftsumme laufen über die Jahre
      let anfang = 0;
      let haft = zufall(3) * 50;
      const verlauf = Array.from({ length: 1 + zufall(8) }, (_v, i) => {
        haft += zufall(4) === 0 ? zufall(100) : 0;
        const ergebnis = zufall(200) - 120;
        // Gewinn und Entnahme im selben Jahr zählen gegeneinander (H 15a, Beispiel 3); mit Entnahmen nur in anderen Jahren gilt die Grenze genau
        const v = { anfang, haft, ergebnis, einlagen: zufall(3) === 0 ? zufall(150) : 0, entnahmen: ergebnis <= 0 && zufall(2) === 0 ? zufall(150) : 0 };
        anfang += v.ergebnis + v.einlagen - v.entnahmen;
        return { v, jahr: jahr(i + 1, v) };
      });
      const r = kommanditistenverluste(verlauf.map((x) => x.jahr));
      // let: Summen bis zum Jahr; Entnahmen, denen nie ein ausgeglichener Verlust gegenüberstand, rechnet Abs. 3 Satz 2 nicht zu, danach gilt die Grenze nicht mehr
      let abgezogen = 0;
      let eingesetzt = 0;
      for (const [i, j] of r.entries()) {
        const { einlagen = 0, entnahmen = 0 } = verlauf[i]?.v ?? {};
        abgezogen -= j.einkuenfte;
        eingesetzt += (einlagen - entnahmen) * T;
        if (abgezogen <= 0 && eingesetzt + j.haftung.offen < 0) break;
        geprueft += 1;
        expect(abgezogen, JSON.stringify(verlauf.map((x) => x.v))).toBeLessThanOrEqual(eingesetzt + j.haftung.offen);
        expect(Math.min(j.nichtAusgleichsfaehig, j.davonHaftung, j.einlageminderung, j.verrechenbar.ende, j.ausgleichsfaehig)).toBeGreaterThanOrEqual(0);
        expect(j.haftung.offen).toBeLessThanOrEqual(j.haftung.haftsumme);
      }
    }
    expect(geprueft).toBeGreaterThan(5_000);
  });
});

describe("Haftung nach § 172 Abs. 4 HGB", () => {
  it("lebt mit der Rückzahlung der Einlage auf und endet mit der erneuten Einzahlung", () => {
    const r = kommanditistenverluste([
      jahr(1, { anfang: 0, einlagen: 100, haft: 100 }),
      jahr(2, { anfang: 100, entnahmen: 40, haft: 100 }),
      jahr(3, { anfang: 60, einlagen: 30, haft: 100 }),
      jahr(4, { anfang: 90, ergebnis: 10, haft: 100 }),
    ]);
    expect(r.map((j) => [j.haftung.geleistet / T, j.haftung.offen / T])).toEqual([
      [100, 0],
      [100, 40],
      [100, 10],
      [100, 0],
    ]);
  });

  it("richtet sich nach der Handelsbilanz, nicht nach der Ergänzungsbilanz", () => {
    const [r] = kommanditistenverluste([jahr(1, { anfang: 150, entnahmen: 30, haft: 100, geleistet: 100, ergaenzung: 50 })]);
    // Kapital 120 mit Ergänzungsbilanz, 70 laut Handelsbilanz
    expect(r?.haftung).toMatchObject({ wiederaufgelebt: 30 * T, offen: 30 * T });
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

  it("rechnet nur zu, was die auflebende Haftung nicht deckt (Herrmann/Heuer/Raupach, Anm. 150)", () => {
    const [, zweites] = kommanditistenverluste([
      jahr(1, { anfang: 100, ergebnis: -100, haft: 50, geleistet: 100 }),
      jahr(2, { anfang: 0, entnahmen: 80, haft: 50 }),
    ]);
    expect(zweites).toMatchObject({ einlageminderung: 30 * T, haftung: { offen: 50 * T }, verrechenbar: { ende: 30 * T } });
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

  it("OFD Frankfurt 22.3.2002, Tz. 3.2.4: höchstens die wegen der Haftung ausgeglichenen Verluste", () => {
    const [, zweites] = kommanditistenverluste([jahr(1, { anfang: 100, ergebnis: -160, haft: 200, geleistet: 100 }), jahr(2, { anfang: -60, haft: 120 })]);
    expect(zweites).toMatchObject({ haftungsminderung: 60 * T, verrechenbar: { ende: 60 * T } });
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
