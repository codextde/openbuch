import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, lohnposten } from "../lohnarten.ts";
import { journalWerte } from "./lohn-journal.ts";
import type { VorsorgeVertrag } from "./lohn-vorsorge.ts";

/*
 * Kosten des Betriebs im Lohnjournal mit Betriebsrente (§ 1a BetrAVG, § 100 EStG). Werte 2026 in Bremen: KV 14,6 % mit 2,9 %
 * Zusatzbeitrag, PV 3,6 %, RV 18,6 %, AV 2,6 %; U1 1,6 %, U2 0,44 %, Insolvenzgeldumlage 0,15 %.
 */

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290, freiwillig: false },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const VERTRAG: VorsorgeVertrag = {
  ...{ id: "22222222-2222-4222-8222-222222222222", weg: "direktversicherung", anbieter: "Leben", ab: "2026-01-01", bis: null, abstand: 1 },
  ...{ umwandlung: 0, einmalzahlung: false, zuschuss: 1500, arbeitgeber: 0, foerderung: false, beitrag2016: 0, ruht: false },
};
const verbraucht = (werte: Partial<NonNullable<LohnabrechnungEingabe["vorsorgeStand"]>>) => ({
  ...{ arbeitgeber: 0, nr63: 0, gefoerdert: 0, foerderbetrag: 0, svFrei: 0 },
  ...werte,
});

function werte(person: Partial<LohnStammdaten>, vertrag: Partial<VorsorgeVertrag>, mehr: Partial<LohnabrechnungEingabe>) {
  const stammdaten = { ...PERSON, ...person, vorsorge: [{ ...VERTRAG, ...vertrag }] };
  const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", stammdaten, ...mehr });
  if (!r.ok) throw new Error(r.meldung);
  const { sv } = r;
  return journalWerte({
    ...{ ...r, personalnummer: 1, name: "Lena Beispiel", jahr: 2026, monat: 10, kostenstelle: "" },
    ...{ svArbeitnehmer: sv.arbeitnehmer, svArbeitgeber: sv.arbeitgeber, pauschsteuer: sv.pauschsteuer },
  });
}

describe("Kosten gesamt mit Betriebsrente", () => {
  it("zählt 200 € Umwandlung und 30 € Zuschuss mit: 4.915,38 € Brutto, 1.114,29 € Beiträge und Umlagen, 230,00 € Betriebsrente = 6.259,67 €", () => {
    const abgeltung = lohnposten("urlaubsabgeltung", LOHNARTEN.urlaubsabgeltung, { betrag: 1615_38, menge: null, satz: null, bezeichnung: "" }, null);
    if (!abgeltung.ok) throw new Error(abgeltung.meldung);
    const bisher = 9 * 3300_00;
    const w = werte(
      { austritt: "2026-10-31" },
      { umwandlung: 200_00 },
      {
        posten: [abgeltung.posten],
        jahresstand: {
          ...{ svTage: 270, arbeitslohn: bisher, freibetrag: 0, hinzurechnung: 0, einmalig: 0 },
          beitragspflichtig: { kv: bisher, pv: bisher, rvAv: bisher },
        },
        vorsorgeStand: verbraucht({ nr63: 9 * 230_00, svFrei: 9 * 230_00 }),
      },
    );
    expect(w).toMatchObject({ brutto: 4915_38, vorsorge: 230_00, kosten: 6259_67 });
  });

  it("zählt sie auch in Kurzarbeit mit: 250 € Umwandlung, 37,50 € Zuschuss und 50 € vom Betrieb, zusammen 4.034,05 €", () => {
    const w = werte(
      { monatsgehalt: 4500_00, steuerklasse: 3, kinderfreibetraege: 1000, pflege: { kinderlosenzuschlag: false, kinderUnter25: 1 } },
      { umwandlung: 250_00, arbeitgeber: 50_00 },
      {
        kurzarbeit: { steuerklasse: 3, faktor: 1000, leistungssatz: 1, ohneSteuer: false, istZusatz: 0, krank: 0, ausfall: 6000, sollStunden: 16000 },
        vorsorgeStand: verbraucht({ arbeitgeber: 9 * 50_00, nr63: 9 * 337_50, svFrei: 9 * 337_50 }),
      },
    );
    expect(w).toMatchObject({ brutto: 2562_50, vorsorge: 337_50, kosten: 4034_05 });
  });

  it("zieht den Förderbetrag nach § 100 EStG ab: 80 € vom Betrieb, 24 € vom Finanzamt, zusammen 3.016,16 €", () => {
    const vorsorgeStand = verbraucht({ arbeitgeber: 720_00, gefoerdert: 720_00, foerderbetrag: 216_00, svFrei: 720_00 });
    const w = werte({ monatsgehalt: 2400_00 }, { arbeitgeber: 80_00, foerderung: true }, { vorsorgeStand });
    expect(w).toMatchObject({ brutto: 2400_00, vorsorge: 56_00, kosten: 3016_16 });
  });
});
