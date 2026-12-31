import { describe, expect, it } from "vitest";
import { bescheinigungZeilen } from "../openbuch/bescheinigung-zeilen.ts";
import { grundlohnJeStunde, LOHNARTEN, type LohnartKey, lohnposten, type Lohnposten, monatslohn, stundensatz } from "../lohnarten.ts";
import { zaehltIm } from "../lohnintervalle.ts";
import { lohnkirchensteuer, lohnsteuer } from "../lohnsteuer/index.ts";
import { pfaendungsfrei } from "../pfaendung.ts";
import { type Jahresstand, lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten, pauschaleSteuern, vorschussWirkung } from "./index.ts";

/* Bezüge und Abzüge neben dem Grundlohn, Stundenlohn und Teilmonate; von Hand gerechnet mit den Werten 2026 */

const LENA: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3000_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: "ev",
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const MINI: LohnStammdaten = { ...LENA, art: "minijob", monatsgehalt: 150_00, konfession: null, umlagen: { u1: 80, u2: 22 } };
const JAHR: Jahresstand = {
  svTage: 300,
  arbeitslohn: 30000_00,
  freibetrag: 0,
  hinzurechnung: 0,
  beitragspflichtig: { kv: 30000_00, pv: 30000_00, rvAv: 30000_00 },
  einmalig: 0,
};

const posten = (key: LohnartKey, e: { betrag?: number; menge?: number; satz?: number }, stundenlohn: number | null = 20_00): Lohnposten => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag: e.betrag ?? null, menge: e.menge ?? null, satz: e.satz ?? null }, stundenlohn);
  if (!p.ok) throw new Error(p.meldung);
  return p.posten;
};
const eingabe = (extra: Partial<LohnabrechnungEingabe> = {}, stammdaten: Partial<LohnStammdaten> = {}): LohnabrechnungEingabe => ({
  jahr: 2026,
  monat: 11,
  stammdaten: { ...LENA, ...stammdaten },
  bundesland: "NW",
  jahresstand: JAHR,
  ...extra,
});
function rechne(extra?: Partial<LohnabrechnungEingabe>, stammdaten?: Partial<LohnStammdaten>) {
  const r = lohnabrechnung(eingabe(extra, stammdaten));
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const wie = (entgelt: number) => rechne({ entgelt });

describe("Zuschläge für Nacht, Sonntag und Feiertag", () => {
  const nacht = (menge: number, grundlohn: number, satz?: number) =>
    rechne({ posten: [posten("nachtzuschlag", { menge, ...(satz ? { satz } : {}) }, grundlohn)] }, { monatsgehalt: 5000_00 });
  const teile = (r: ReturnType<typeof rechne>) => r.bestandteile.slice(1).map((b) => [b.bezeichnung, b.betrag, b.steuerpflichtig, b.svPflichtig]);

  it("lässt den Zuschlag aus höchstens 25 € Grundlohn beitragsfrei und aus höchstens 50 € steuerfrei", () => {
    // 20 Stunden zu 25 % von 40 €: 200 €, frei aus 25 € sind 125 €
    const r = nacht(20_00, 40_00);
    expect(teile(r)).toEqual([
      ["Nachtzuschlag", 125_00, false, false],
      ["Nachtzuschlag, Grundlohn über 25 €", 75_00, false, true],
    ]);
    expect(r).toMatchObject({ brutto: 5200_00, svBrutto: 5075_00, steuerBrutto: 5000_00 });
    expect(teile(nacht(20_00, 60_00))).toEqual([
      ["Nachtzuschlag", 125_00, false, false],
      ["Nachtzuschlag, Grundlohn über 25 €", 125_00, false, true],
      ["Nachtzuschlag, über den Grenzen", 50_00, true, true],
    ]);
    expect(teile(nacht(20_00, 20_00))).toEqual([["Nachtzuschlag", 100_00, false, false]]);
  });

  it("versteuert, was über dem Höchstsatz liegt", () => {
    // 10 € je Stunde sind 50 % von 20 €, frei sind 25 %
    expect(teile(nacht(20_00, 20_00, 10_00))).toEqual([
      ["Nachtzuschlag", 100_00, false, false],
      ["Nachtzuschlag, über den Grenzen", 100_00, true, true],
    ]);
  });

  it("nimmt den Grundlohn aus dem 4,35fachen der Wochenstunden", () => {
    expect(grundlohnJeStunde(4500_00, 40_00)).toBe(25_86);
  });
});

describe("Pauschale Steuer im Minijob", () => {
  const minijob = (p: Lohnposten) => rechne({ monat: 1, posten: [p] }, { ...MINI, monatsgehalt: 500_00 });

  it("nimmt 25 % auf Erholungsbeihilfe, Betriebsveranstaltung und eigene Lohnarten, neben der Pauschsteuer von 2 %", () => {
    const erholung = minijob(posten("erholungsbeihilfe", { betrag: 156_00 }));
    expect(erholung).toMatchObject({ svBrutto: 500_00, sv: { pauschsteuer: 10_00 } });
    expect(pauschaleSteuern(erholung.bestandteile).p25).toEqual({ lohnsteuer: 39_00, soli: 2_14, kirchensteuer: 0 });
    expect(erholung.hinweise.join(" ")).toContain("keine Religion eingetragen");

    const feier = minijob(posten("betriebsveranstaltung", { betrag: 150_00 }));
    expect(pauschaleSteuern(feier.bestandteile).p25).toEqual({ lohnsteuer: 10_00, soli: 55, kirchensteuer: 0 });

    const eigene = lohnposten(
      "eigene",
      { name: "Fahrkostenzuschuss", gruppe: "sachbezug", basis: "pauschal25" },
      { betrag: 100_00, menge: null, satz: null },
      null,
    );
    if (!eigene.ok) throw new Error(eigene.meldung);
    expect(pauschaleSteuern(minijob(eigene.posten).bestandteile).p25.lohnsteuer).toBe(25_00);
  });
});

describe("laufende Bezüge", () => {
  it("rechnet Überstunden mit Zuschlag wie ein höheres Gehalt", () => {
    const r = rechne({ posten: [posten("ueberstunden", { menge: 10_50 }), posten("ueberstundenzuschlag", { menge: 10_50 })] });
    // 10,5 Stunden × 20 € und × 5 €
    expect(r.bestandteile.map((b) => [b.bezeichnung, b.betrag, b.menge, b.satz])).toEqual([
      ["Gehalt", 3000_00, undefined, undefined],
      ["Überstunden", 210_00, 1050, 20_00],
      ["Überstundenzuschlag", 52_50, 1050, 5_00],
    ]);
    const gehalt = wie(3262_50);
    expect([r.brutto, r.lohnsteuer, r.sv.arbeitnehmer, r.auszahlung]).toEqual([3262_50, gehalt.lohnsteuer, gehalt.sv.arbeitnehmer, gehalt.auszahlung]);
  });

  it("zieht Minusstunden vom Lohn ab, aber nie unter null", () => {
    expect(rechne({ posten: [posten("minusstunden", { menge: 5_00 })] }).brutto).toBe(2900_00);
    expect(lohnabrechnung(eingabe({ posten: [posten("minusstunden", { menge: 200_00 })] }))).toMatchObject({ ok: false, grund: "ungueltig" });
  });

  it("zahlt beim Stundenlohn die eingetragenen Stunden und verlangt sie", () => {
    const lohn = { stundenlohn: 15_00, monatsgehalt: monatslohn(15_00, 40_00) };
    expect(lohn.monatsgehalt).toBe(2600_00);
    expect(stundensatz(2600_00, 40_00)).toBe(15_00);
    const r = rechne({ posten: [posten("stunden", { menge: 160_00 }, 15_00)] }, lohn);
    expect(r).toMatchObject({ brutto: 2400_00, auszahlung: wie(2400_00).auszahlung });
    expect(lohnabrechnung(eingabe({}, lohn))).toMatchObject({ ok: false, meldung: "Die Stunden für November 2026 fehlen." });
  });
});

describe("Sachbezüge und Pauschalsteuer", () => {
  it("lässt Sachbezüge bis 50 € im Monat frei und macht darüber alles pflichtig", () => {
    const frei = rechne({ posten: [posten("sachbezug50", { betrag: 50_00 })] });
    expect(frei).toMatchObject({ brutto: 3000_00, auszahlung: wie(3000_00).auszahlung });
    expect(frei.bestandteile[1]).toMatchObject({ betrag: 50_00, gesamtbrutto: false, wirkung: "info" });
    const zwei = rechne({ posten: [posten("sachbezug50", { betrag: 30_00 }), posten("sachbezug50", { betrag: 30_00 })] });
    expect(zwei).toMatchObject({ brutto: 3060_00, steuerBrutto: 3060_00, svBrutto: 3060_00, auszahlung: wie(3060_00).auszahlung - 60_00 });
    expect(zwei.hinweise.join(" ")).toContain("Freigrenze");
  });

  it("nimmt Geschenke bis 60 € je Anlass aus und versteuert darüber alles", () => {
    expect(rechne({ posten: [posten("geschenk60", { betrag: 60_00 }), posten("geschenk60", { betrag: 60_00 })] }).brutto).toBe(3000_00);
    expect(rechne({ posten: [posten("geschenk60", { betrag: 60_01 })] })).toMatchObject({ brutto: 3060_01, steuerBrutto: 3060_01 });
  });

  it("besteuert über 110 € einer Betriebsveranstaltung pauschal mit 25 %, beitragsfrei und zulasten des Betriebs", () => {
    const r = rechne({ posten: [posten("betriebsveranstaltung", { betrag: 150_00 })] });
    expect(r.bestandteile.slice(1).map((b) => [b.betrag, b.gesamtbrutto, b.pauschal])).toEqual([
      [110_00, false, undefined],
      [40_00, true, { satz: 2500, lohnsteuer: 10_00, soli: 55, kirchensteuer: 90 }],
    ]);
    const ohne = wie(3000_00);
    expect(r).toMatchObject({ brutto: 3040_00, steuerBrutto: 3000_00, svBrutto: 3000_00, lohnsteuer: ohne.lohnsteuer, auszahlung: ohne.auszahlung });
  });

  it("besteuert ein Sachgeschenk mit 30 % nach § 37b EStG und nimmt Beiträge davon", () => {
    const r = rechne({ posten: [posten("sachgeschenk", { betrag: 100_00 })] });
    expect(r.bestandteile[1]!.pauschal).toEqual({ satz: 3000, lohnsteuer: 30_00, soli: 1_65, kirchensteuer: 2_70 });
    expect(r).toMatchObject({ steuerBrutto: 3000_00, svBrutto: 3100_00, sv: { einmalig: { kvPv: 100_00, rvAv: 100_00, rv: 9_30 } } });
    expect(r.auszahlung).toBe(wie(3000_00).auszahlung - r.sv.einmalig!.kv - r.sv.einmalig!.pv - r.sv.einmalig!.rv - r.sv.einmalig!.av);
  });
});

describe("Zuschüsse und Fahrten", () => {
  const mitZuschuessen = () =>
    rechne({
      posten: [
        posten("jobticket", { betrag: 63_00 }),
        posten("jobticket_firma", { betrag: 49_00 }),
        posten("fahrtkosten", { betrag: 114_00 }),
        posten("internet", { betrag: 50_00 }),
        posten("mahlzeiten", { betrag: 45_70 }),
        posten("verpflegung", { betrag: 28_00 }),
        posten("kilometergeld", { betrag: 60_00 }),
      ],
    });

  it("zahlt sie ohne Abzüge aus; Ticket und Essen vom Betrieb mindern oder erhöhen die Auszahlung nicht", () => {
    const [r, ohne] = [mitZuschuessen(), wie(3000_00)];
    expect(r).toMatchObject({ lohnsteuer: ohne.lohnsteuer, sv: ohne.sv, auszahlung: ohne.auszahlung + 63_00 + 114_00 + 50_00 + 28_00 + 60_00 });
    // Verpflegung und Kilometergeld sind Auslagen, sie stehen unter dem Netto
    expect(r.brutto).toBe(3000_00 + 63_00 + 114_00 + 50_00 + 45_70);
  });

  it("nimmt 15 % auf den Fahrtkostenzuschuss und 25 % auf Internet und Mahlzeiten, beides zulasten des Betriebs", () => {
    // 114,00 × 15 % = 17,10; (50,00 + 45,70) × 25 % = 12,50 + 11,42 (abgerundet)
    expect(pauschaleSteuern(mitZuschuessen().bestandteile).p25.lohnsteuer).toBe(17_10 + 12_50 + 11_42);
  });

  it("führt sie in den Zeilen 17, 18 und 20 der Lohnsteuerbescheinigung", () => {
    expect(bescheinigungZeilen(mitZuschuessen().bestandteile)).toEqual({ 17: 112_00, 18: 114_00, 20: 28_00 });
  });
});

describe("Abfindung", () => {
  it("ist beitragsfrei und wird ohne Fünftelregelung wie ein sonstiger Bezug besteuert", () => {
    const abfindung = rechne({ posten: [posten("abfindung", { betrag: 10000_00 })] });
    const praemie = rechne({ posten: [posten("praemie", { betrag: 10000_00 })] });
    expect(abfindung).toMatchObject({ steuerBrutto: 13000_00, svBrutto: 3000_00 });
    expect(abfindung.sv.arbeitnehmer).toBe(wie(3000_00).sv.arbeitnehmer);
    // Ohne Beiträge fehlt die Vorsorgepauschale auf die Abfindung, die Steuer ist deshalb höher als auf eine Prämie
    expect(abfindung.lohnsteuer).toBeGreaterThan(praemie.lohnsteuer);
  });
});

describe("Vorschuss, Abschlag und Abzüge nach dem Netto", () => {
  const netto = wie(3000_00).auszahlung;

  it("ändern nur die Auszahlung", () => {
    const r = rechne({ posten: [posten("auslagen", { betrag: 80_00 }), posten("abschlag", { betrag: 500_00 }), posten("nettoabzug", { betrag: 20_00 })] });
    expect(r).toMatchObject({ brutto: 3000_00, netto, auszahlung: netto - 440_00 });
  });

  it("verrechnet einen Vorschuss ab dem nächsten Monat, eine private Rückzahlung mindert nur den Rest", () => {
    const november = rechne({ posten: [posten("vorschuss", { betrag: 1000_00 })] });
    expect(november.auszahlung).toBe(netto + 1000_00);
    const offen = vorschussWirkung(november.bestandteile);
    expect(offen).toBe(1000_00);
    const dezember = rechne({ monat: 12, vorschussOffen: offen - 300_00 });
    expect(dezember.auszahlung).toBe(netto - 700_00);
    expect(vorschussWirkung(dezember.bestandteile)).toBe(-700_00);
    const zurueck = rechne({ posten: [posten("rueckzahlung", { betrag: 300_00 })] });
    expect([zurueck.auszahlung, vorschussWirkung(zurueck.bestandteile)]).toEqual([netto, -300_00]);
  });

  it("rechnet einen Sachbezug auf den unpfändbaren Betrag an (§ 850e Nr. 3 ZPO)", () => {
    const mit = (vorschussOffen: number) => rechne({ posten: [posten("sachbezug", { betrag: 500_00 })], vorschussOffen });
    const { netto } = mit(0);
    const frei = pfaendungsfrei(netto, 0, 2026, 11)!;
    const [erlaubt, zuViel] = [mit(netto - frei), mit(netto - frei + 1)];
    expect(erlaubt.auszahlung).toBe(frei - 500_00);
    expect(erlaubt.hinweise.join()).not.toContain("unpfändbar");
    expect(zuViel.hinweise.join()).toContain("unpfändbar");
  });

  it("macht aus einer negativen Auszahlung einen Vorschuss, bis er abgetragen ist", () => {
    const r = rechne({ posten: [posten("abschlag", { betrag: netto + 2500_00 })] });
    expect(r.auszahlung).toBe(0);
    expect(r.bestandteile.at(-1)).toMatchObject({ bezeichnung: "Vorschuss aus Überzahlung", betrag: 2500_00 });
    const offen = vorschussWirkung(r.bestandteile);
    const naechster = rechne({ monat: 12, vorschussOffen: offen });
    expect(naechster.auszahlung).toBe(Math.max(netto - offen, 0));
    expect(offen + vorschussWirkung(naechster.bestandteile)).toBe(Math.max(offen - netto, 0));
  });
});

describe("Korrektur eines früheren Monats", () => {
  const netto = wie(3000_00).auszahlung;
  const korrektur = (offen: number, id = "k1") => ({ id, bezeichnung: "Korrektur aus März 2026", offen });

  it("zahlt eine Nachzahlung aus, ohne Brutto, Steuer und Beiträge des Monats zu ändern", () => {
    const r = rechne({ korrekturen: [korrektur(120_00)] });
    expect(r).toMatchObject({ brutto: 3000_00, netto, auszahlung: netto + 120_00, lohnsteuer: wie(3000_00).lohnsteuer });
    expect(r.bestandteile.at(-1)).toMatchObject({ lohnart: "korrektur", korrektur: "k1", betrag: 120_00, wirkung: "netto" });
    expect(r.hinweise.join(" ")).not.toContain("reicht nicht");
  });

  it("zieht eine Überzahlung höchstens bis null ab, Nachzahlungen zählen vorher dazu", () => {
    const r = rechne({ korrekturen: [korrektur(-9000_00), korrektur(50_00, "k2")], vorschussOffen: 100_00 });
    expect(r.auszahlung).toBe(0);
    expect(r.bestandteile.filter((b) => b.wirkung === "netto").map((b) => [b.korrektur, b.betrag])).toEqual([
      ["k2", 50_00],
      ["k1", -(netto + 50_00)],
    ]);
    expect(r.hinweise.some((h) => h.includes("§ 850c ZPO"))).toBe(true);
    expect(rechne({ korrekturen: [korrektur(-10_00)] }).hinweise.some((h) => h.includes("§ 850c ZPO"))).toBe(false);
  });
});

describe("Teilmonat", () => {
  it("kürzt Gehalt und Grenzen nach Tagen und rechnet die Steuer mit der Tagestabelle", () => {
    const r = rechne({}, { eintritt: "2026-11-16" });
    expect(r).toMatchObject({ brutto: 1500_00, steuertage: 15, svTage: 15 });
    const tag = lohnsteuer(2026, { LZZ: 4, RE4: 100_00, STKL: 1, KVZ: 290, R: 1 });
    if (!tag.ok) throw new Error(tag.meldung);
    expect([r.lohnsteuer, r.soli, r.kirchensteuer]).toEqual([tag.LSTLZZ * 15, tag.SOLZLZZ * 15, lohnkirchensteuer(tag.BK, "NW") * 15]);
    expect(r.sv.kv.an).toBe(109_50);
    // 5.812,50 € und 8.450 € für 15 von 30 Tagen
    expect(rechne({}, { eintritt: "2026-11-16", monatsgehalt: 20000_00 }).sv.bemessung).toMatchObject({ kvPv: 2906_25, rvAv: 4225_00 });
  });

  it("rechnet das Gehalt nach der Methode des Betriebs", () => {
    const im = (methode: "kalendertage" | "dreissigstel" | "arbeitstage", arbeitszeit: number[] = [800, 800, 800, 800, 800, 0, 0]) =>
      lohnabrechnung({ ...eingabe({ monat: 10, teilmonat: { methode, arbeitszeit } }, { austritt: "2026-10-16", monatsgehalt: 3100_00 }) });
    // 16 von 31 Tagen, 16 von 30, 12 von 22 Arbeitstagen
    expect(im("kalendertage")).toMatchObject({ brutto: 1600_00, svTage: 16 });
    expect(im("dreissigstel")).toMatchObject({ brutto: 1653_33 });
    expect(im("arbeitstage")).toMatchObject({ brutto: 1690_91 });
    expect(im("arbeitstage", [])).toMatchObject({ ok: false, grund: "ungueltig" });
    // Vom 2. bis 31. sind es 30 Tage; der ganze Monat zählt immer 30
    expect(rechne({ monat: 10 }, { eintritt: "2026-10-02" }).svTage).toBe(30);
    expect(rechne({ monat: 2 }).svTage).toBe(30);
  });

  it("rechnet im Übergangsbereich mit dem auf den Monat hochgerechneten Entgelt", () => {
    const ganz = rechne({ entgelt: 900_00 }, { monatsgehalt: 900_00 });
    const halb = rechne({}, { monatsgehalt: 900_00, eintritt: "2026-11-16" });
    expect(halb.brutto).toBe(450_00);
    expect(halb.sv.bemessung.rvAv).toBe(Math.round(ganz.sv.bemessung.rvAv / 2));
    expect(halb.sv.bemessung.arbeitnehmer).toBe(Math.round(ganz.sv.bemessung.arbeitnehmer! / 2));
  });

  it("kürzt im Minijob die Mindestbemessung der Rentenversicherung", () => {
    const r = rechne({}, { ...MINI, eintritt: "2026-11-21" });
    // 50 € in 10 Tagen: mindestens 175 € × 10/30 = 58,33 €; 18,6 % = 10,85 €, davon der Betrieb 15 % von 50 €
    expect(r.sv.rv).toEqual({ an: 3_35, ag: 7_50 });
  });
});

describe("wiederkehrende Eingaben", () => {
  it("zählen im Takt ab dem ersten bis zum letzten Monat", () => {
    const quartal = { von: "2026-02", bis: "2026-12", intervall: "vierteljaehrlich" as const };
    const monate = Array.from({ length: 14 }, (_, i) => `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
    expect(monate.filter((m) => zaehltIm(quartal, m))).toEqual(["2026-02", "2026-05", "2026-08", "2026-11"]);
    expect(monate.filter((m) => zaehltIm({ von: "2026-03", bis: null, intervall: "einmal" }, m))).toEqual(["2026-03"]);
  });
});
