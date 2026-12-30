import { describe, expect, it } from "vitest";
import type { Reise, ReisetagAngabe, Reisender } from "./reise.ts";
import { dreimonatsfristAb, kalendertage, reisedauer, tagesarten, verpflegungstage } from "./verpflegung.ts";

/* Die Beispiele stehen im BMF-Schreiben vom 22. Dezember 2026 (Rn. in Klammern) und in dem zu Auslandsreisen vom selben Tag */

const tag = (datum: string, rest: Partial<ReisetagAngabe> = {}): ReisetagAngabe => ({ datum, ort: "", mahlzeiten: {}, nacht: null, privat: false, ...rest });

function reise(von: string, bis: string, rest: Partial<Reise> = {}): Reise {
  const [beginn, beginnZeit] = von.split(" ") as [string, string];
  const [ende, endeZeit] = bis.split(" ") as [string, string];
  return {
    ...{ reisender: "mitarbeiter", beginn, beginnZeit, ende, endeZeit, uebernachtung: beginn !== ende, unterbrechung: 0 },
    ...{ tage: kalendertage(beginn, ende).map((d) => tag(d)), einsatzortSeit: null, fahrten: [], ausgaben: [] },
    ...rest,
  };
}

const betraege = (r: Reise) => verpflegungstage(r).map((t) => t.betrag);

describe("Art des Reisetags", () => {
  it("eintägig zählt erst mehr als 8 Stunden", () => {
    expect(tagesarten(reise("2026-05-05 08:00", "2026-05-05 16:00"))).toEqual([null]);
    expect(tagesarten(reise("2026-05-05 08:00", "2026-05-05 16:01"))).toEqual(["eintaegig"]);
  });

  it("zieht die Stunden im Betrieb zwischen zwei Terminen ab (Rn. 48 Beispiel 1)", () => {
    const r = reise("2026-05-05 08:00", "2026-05-05 19:00", { unterbrechung: 120 });
    expect(reisedauer(r)).toBe(9 * 60);
    expect(betraege(r)).toEqual([1400]);
    expect(betraege({ ...r, unterbrechung: 180 })).toEqual([0]);
  });

  it("rechnet über Nacht ohne Übernachtung am Tag mit dem größeren Teil ab (Rn. 48 Beispiele 2 und 4)", () => {
    const ohne = { uebernachtung: false };
    expect(tagesarten(reise("2026-05-05 19:30", "2026-05-06 06:00", ohne))).toEqual([null, "eintaegig"]);
    expect(tagesarten(reise("2026-05-05 17:00", "2026-05-06 01:30", ohne))).toEqual(["eintaegig", null]);
    expect(tagesarten(reise("2026-05-05 20:00", "2026-05-06 03:00", ohne))).toEqual([null, null]);
  });

  it("zählt beide Tage, wenn jeder für sich mehr als 8 Stunden hat, und ab 24 Stunden die volle Pauschale", () => {
    const ohne = { uebernachtung: false };
    expect(betraege(reise("2026-05-05 14:00", "2026-05-06 09:00", ohne))).toEqual([1400, 1400]);
    expect(betraege(reise("2026-05-05 17:00", "2026-05-06 18:00", ohne))).toEqual([0, 2800]);
  });

  it("zählt jeden Tag für sich, wenn das günstiger ist: 24 Stunden am ersten, mehr als 8 am zweiten", () => {
    const ohne = { uebernachtung: false };
    expect(tagesarten(reise("2026-05-05 00:00", "2026-05-06 23:00", ohne))).toEqual(["ganztag", "eintaegig"]);
    expect(tagesarten(reise("2026-05-05 00:00", "2026-05-06 08:00", ohne))).toEqual(["ganztag", null]);
    // Im Ausland ist der kleine Satz mehr als die Hälfte: zwei Tage bringen mehr als einmal 24 Stunden
    const tage = ["2026-05-05", "2026-05-06"].map((d) => tag(d, { ort: "Belgien" }));
    expect(betraege(reise("2026-05-05 08:00", "2026-05-06 18:00", { ...ohne, tage }))).toEqual([4000, 4000]);
    // Wann die Pause lag, ist nicht bekannt: Sie zählt an jedem der beiden Tage
    expect(tagesarten(reise("2026-05-05 14:00", "2026-05-06 09:00", { ...ohne, unterbrechung: 90 }))).toEqual(["eintaegig", null]);
  });

  it("mit Übernachtung zählen An- und Abreise ohne Mindestdauer (Rn. 50 Beispiel 2)", () => {
    expect(betraege(reise("2026-05-04 10:30", "2026-05-07 01:45"))).toEqual([1400, 2800, 2800, 1400]);
    expect(betraege(reise("2019-05-06 22:00", "2019-05-07 02:00"))).toEqual([1200, 1200]);
  });
});

describe("Gestellte Mahlzeiten", () => {
  const dreiTage = (zuzahlung: { fruehstueck?: number; mittag?: number; abend?: number } = {}) =>
    reise("2026-05-04 08:00", "2026-05-06 18:00", {
      tage: [
        tag("2026-05-04"),
        tag("2026-05-05", { mahlzeiten: { fruehstueck: zuzahlung.fruehstueck ?? 0, mittag: zuzahlung.mittag ?? 0, abend: zuzahlung.abend ?? 0 } }),
        tag("2026-05-06", { mahlzeiten: { fruehstueck: zuzahlung.fruehstueck ?? 0 } }),
      ],
    });

  it("kürzen um 20 und 40 Prozent des vollen Satzes (Rn. 77 Beispiel 1)", () => {
    expect(betraege(dreiTage())).toEqual([1400, 0, 840]);
  });

  it("die Zuzahlung mindert nur die Kürzung ihrer Mahlzeit (Rn. 78 Abwandlung 1, Rn. 79)", () => {
    expect(betraege(dreiTage({ fruehstueck: 600, mittag: 700, abend: 700 }))).toEqual([1400, 1960, 1400]);
    expect(betraege(dreiTage({ mittag: 1200, abend: 1200 }))).toEqual([1400, 2240, 840]);
  });

  it("nie unter null (Rn. 78 Beispiel 2)", () => {
    const r = reise("2026-05-05 05:00", "2026-05-05 22:00", { tage: [tag("2026-05-05", { mahlzeiten: { mittag: 0, abend: 0 } })] });
    expect(verpflegungstage(r)[0]).toMatchObject({ satz: 1400, kuerzung: 1400, betrag: 0 });
  });

  it("über Nacht kürzt auch die Mahlzeit am anderen Tag (Rn. 77 Beispiel 2)", () => {
    const tage = [tag("2026-05-05", { mahlzeiten: { abend: 0 } }), tag("2026-05-06")];
    expect(betraege(reise("2026-05-05 20:00", "2026-05-06 04:30", { uebernachtung: false, tage }))).toEqual([0, 280]);
  });

  it("kürzen beim Unternehmer nichts", () => {
    const alle = (reisender: Reisender) => betraege({ ...dreiTage(), reisender });
    expect(alle("inhaber")).toEqual([1400, 2800, 1400]);
    expect(alle("gesellschafter")).toEqual([1400, 0, 840]);
  });
});

describe("Ausland", () => {
  it("rechnet jeden Tag nach seinem Ort (Rn. 53 Beispiel 1)", () => {
    const tage = [
      tag("2026-05-04"),
      tag("2026-05-05", { ort: "Belgien" }),
      tag("2026-05-06", { ort: "Niederlande" }),
      tag("2026-05-07", { ort: "Niederlande" }),
    ];
    expect(verpflegungstage(reise("2026-05-04 20:00", "2026-05-07 22:30", { tage })).map((t) => t.satz)).toEqual([1400, 5900, 5800, 3900]);
  });

  it("kürzt vom vollen Satz des Landes und rechnet einen Tag mit zwei Reisen nur einmal ab", () => {
    const frueh = { mahlzeiten: { fruehstueck: 0 } };
    const strassburg = reise("2026-05-04 08:00", "2026-05-05 12:00", {
      tage: [tag("2026-05-04", { ort: "Frankreich – im Übrigen" }), tag("2026-05-05", { ort: "Frankreich – im Übrigen", ...frueh })],
    });
    const erste = verpflegungstage(strassburg);
    const zweiter = erste[1]!;
    const kopenhagen = reise("2026-05-05 14:00", "2026-05-07 12:00", {
      tage: ["2026-05-05", "2026-05-06", "2026-05-07"].map((d) => tag(d, { ort: "Dänemark" })),
    });
    const [anreise] = verpflegungstage(kopenhagen, new Map([[zweiter.datum, zweiter]]));
    expect(zweiter.betrag + anreise!.betrag).toBe(anreise!.satz - zweiter.kuerzung);
    expect(anreise!.grund).toContain("andere");
  });

  it("zieht die Mahlzeit einer zweiten Reise am selben Tag ab und nennt, was die erste zu viel erstattet hat", () => {
    const abends = reise("2026-05-05 12:00", "2026-05-05 22:00", { tage: [tag("2026-05-05", { mahlzeiten: { abend: 0 } })] });
    const erste = { satz: 1400, kuerzung: 0, betrag: 1400 };
    // Zusammen 14,00 − 11,20 = 2,80 €; die erste Reise hat schon 14,00 € erstattet
    const [zweiter] = verpflegungstage(abends, new Map([["2026-05-05", erste]]));
    expect(zweiter).toMatchObject({ satz: 1400, kuerzung: 1120, betrag: 0, zuViel: 1120 });
    // Eine dritte in Belgien: 59 − 11,20 − 14,00 € schon erstattet; die Kürzung der zweiten bleibt bekannt
    const dritte = reise("2026-05-05 00:00", "2026-05-06 08:00", {
      uebernachtung: false,
      tage: ["2026-05-05", "2026-05-06"].map((d) => tag(d, { ort: "Belgien" })),
    });
    const [tagDrei] = verpflegungstage(dritte, new Map([["2026-05-05", { satz: 1400, kuerzung: 1120, betrag: 1400 }]]));
    expect(tagDrei).toMatchObject({ satz: 5900, betrag: 5900 - 1120 - 1400 });
    expect(tagDrei!.zuViel).toBeUndefined();
  });

  it("nennt den fehlenden Satz", () => {
    const r = reise("2026-05-05 08:00", "2026-05-05 20:00", { tage: [tag("2026-05-05", { ort: "Atlantis" })] });
    expect(verpflegungstage(r)[0]).toMatchObject({ betrag: 0, art: null });
  });
});

describe("Dreimonatsfrist", () => {
  it("endet nach drei vollen Monaten (Rn. 56 Beispiel 1, § 188 BGB)", () => {
    expect(dreimonatsfristAb("2026-04-01")).toBe("2026-07-01");
    expect(dreimonatsfristAb("2026-01-31")).toBe("2026-05-01");
    expect(dreimonatsfristAb("2026-11-30")).toBe("2027-03-01");
    expect(dreimonatsfristAb("2026-12-15")).toBe("2027-03-15");
  });

  it("streicht die Pauschale ab diesem Tag", () => {
    const r = reise("2026-06-29 07:00", "2026-07-02 18:00", { einsatzortSeit: "2026-04-01" });
    expect(betraege(r)).toEqual([1400, 2800, 0, 0]);
  });
});

it("ein privater Tag bekommt keine Pauschale", () => {
  const r = reise("2026-05-04 08:00", "2026-05-06 18:00");
  expect(betraege({ ...r, tage: r.tage.map((t, i) => ({ ...t, privat: i === 1 })) })).toEqual([1400, 0, 1400]);
});
