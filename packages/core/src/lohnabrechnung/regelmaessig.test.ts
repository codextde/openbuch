import { describe, expect, it } from "vitest";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { type LohnIntervall, regelmaessigeBezuege } from "../lohnintervalle.ts";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "./index.ts";

/* Regelmäßiges Entgelt für Midijob und Minijob und das Kalenderjahr eines Minijobs (Geringfügigkeits-Richtlinien 2.2.1) */

const MIDI: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 1950_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};
const bezug = (key: LohnartKey, betrag: number, intervall: LohnIntervall, von = "2026-01", bis: string | null = null) => {
  const p = lohnposten(key, LOHNARTEN[key], { betrag, menge: null, satz: null }, null);
  if (!p.ok) throw new Error(p.meldung);
  return { posten: p.posten, von, bis, intervall };
};
const rechne = (stammdaten: LohnStammdaten, extra: Partial<LohnabrechnungEingabe> = {}) =>
  lohnabrechnung({ jahr: 2026, monat: 6, stammdaten, bundesland: "BY", ...extra });

describe("wiederkehrende Bezüge", () => {
  it("rechnet jährliche, halb- und vierteljährliche Beträge aufs Jahr und lässt Einmaliges, Beendetes und Freies weg", () => {
    const liste = [
      bezug("weihnachtsgeld", 1200_00, "jaehrlich", "2026-11"),
      bezug("praemie", 300_00, "halbjaehrlich"),
      bezug("zulage", 90_00, "vierteljaehrlich"),
      bezug("zulage", 50_00, "monatlich"),
      bezug("praemie", 5000_00, "einmal", "2026-06"),
      bezug("zulage", 400_00, "monatlich", "2026-01", "2026-05"),
      bezug("sachbezug50", 40_00, "monatlich"),
      bezug("urlaubsgeld", 700_00, "jaehrlich", "2027-07"),
    ];
    expect(regelmaessigeBezuege(liste, "2026-06")).toEqual({ monatlich: 80_00, imJahr: 1800_00, steuerMonatlich: 80_00 });
  });

  it("beendet den Midijob, wenn die jährliche Zahlung das regelmäßige Entgelt über 2.000 € hebt", () => {
    const regelmaessig = regelmaessigeBezuege([bezug("weihnachtsgeld", 1950_00, "jaehrlich", "2026-11")], "2026-06");
    expect(rechne(MIDI)).toMatchObject({ sv: { arbeitnehmer: 407_85, arbeitgeber: 456_47 } });
    expect(rechne(MIDI, { regelmaessig })).toMatchObject({ sv: { arbeitnehmer: 412_43, arbeitgeber: 455_14 } });
    // Dieselbe Zahlung auch in den Stammdaten zählt einmal: 1.950 € und ein Zwölftel von 590 € bleiben darunter
    const beides = regelmaessigeBezuege([bezug("weihnachtsgeld", 590_00, "jaehrlich", "2026-11")], "2026-06");
    expect(rechne({ ...MIDI, sonderzahlungen: 590_00 }, { regelmaessig: beides })).toMatchObject({ sv: { arbeitnehmer: 407_85 } });
  });

  it("nimmt eine monatliche Zulage in den voraussichtlichen Jahresarbeitslohn auf", () => {
    const stand = { svTage: 150, arbeitslohn: 20_000_00, freibetrag: 0, hinzurechnung: 0, beitragspflichtig: { kv: 0, pv: 0, rvAv: 0 }, einmalig: 0 };
    const praemie = bezug("praemie", 3000_00, "einmal").posten;
    const zulage = bezug("zulage", 1000_00, "monatlich");
    const mit = rechne(
      { ...MIDI, monatsgehalt: 3000_00 },
      { posten: [zulage.posten, praemie], jahresstand: stand, regelmaessig: regelmaessigeBezuege([zulage], "2026-06") },
    );
    // Wer dasselbe als Gehalt bekommt, zahlt dieselbe Steuer
    const gleich = rechne({ ...MIDI, monatsgehalt: 4000_00 }, { posten: [praemie], jahresstand: stand });
    if (!mit.ok || !gleich.ok) throw new Error("nicht gerechnet");
    expect(mit.lohnsteuer).toBe(gleich.lohnsteuer);
  });
});

describe("Minijob mit schwankendem Lohn", () => {
  const KELLNER: LohnStammdaten = { ...MIDI, art: "minijob", monatsgehalt: 500_00, umlagen: { u1: 80, u2: 22 } };
  // Beispiel 7b der Richtlinien: sechs Monate 700 €, sechs Monate 500 €, zusammen 7.200 € von höchstens 7.236 €
  const jahr = (monat: number) => ({ bisher: (monat - 1) * 700_00, einmalig: 0, monate: 12, rest: 12 - monat });

  it("lässt einen Monat über der Grenze zu, solange das Jahr darunter bleibt", () => {
    const r = rechne(KELLNER, { monat: 6, entgelt: 700_00, minijobJahr: jahr(6) });
    expect(r).toMatchObject({ ok: true, svBrutto: 700_00 });
    expect(r.ok && r.hinweise.join(" ")).toMatch(/liegt über 603,00.€.*höchstens 7\.236,00.€.*voraussichtlich sind es 7\.200,00.€/);
    // Ohne Jahr gilt die Grenze für den Monat
    expect(rechne(KELLNER, { entgelt: 700_00 })).toMatchObject({ ok: false });
  });

  it("lehnt ab, was das Jahr über das Zwölffache hebt, und zählt vereinbarte Sonderzahlungen mit", () => {
    const r = rechne(KELLNER, { monat: 7, entgelt: 700_00, minijobJahr: jahr(7) });
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.meldung).toMatch(/7\.400,00/);
    expect(rechne({ ...KELLNER, sonderzahlungen: 100_00 }, { monat: 6, entgelt: 700_00, minijobJahr: jahr(6) })).toMatchObject({ ok: false });
    expect(rechne(KELLNER, { monat: 7, entgelt: 700_00, minijobJahr: jahr(7), ueberschreitung: { grund: "Krankheitsvertretung", bisher: 0 } })).toMatchObject({
      ok: true,
    });
  });
});
