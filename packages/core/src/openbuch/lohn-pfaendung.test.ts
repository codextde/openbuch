import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnabrechnungEingabe, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { LOHNARTEN, type LohnartKey, lohnposten } from "../lohnarten.ts";
import { lohnBuchung } from "../lohn-buchung.ts";
import { type LohnPfaendung, pfaendungenImMonat, type PfaendbarerLohn } from "./lohn-pfaendung.ts";

const P: LohnPfaendung = {
  id: "11111111-1111-4111-8111-111111111111",
  art: "pfaendung",
  glaeubiger: "Muster Inkasso",
  zugestelltAm: "2026-08-10",
  unterhaltspflichten: 0,
  freibetrag: null,
  betrag: null,
  offen: null,
};
const LOHN: PfaendbarerLohn = { netto: 2500_00, nettoUnterhalt: 2500_00, bar: 2500_00, unpfaendbar: 0 };

function verteile(pfaendungen: Partial<LohnPfaendung>[], lohn: Partial<PfaendbarerLohn> = {}) {
  const r = pfaendungenImMonat(
    pfaendungen.map((p, i) => ({ ...P, id: `p${i}`, ...p })),
    { ...LOHN, ...lohn },
    2026,
    10,
  );
  if (!r.ok) throw new Error(r.meldung);
  return Object.fromEntries(r.posten.map((p) => [p.dritte!.id, -p.betrag]));
}

describe("Verteilung auf die Gläubiger", () => {
  // Tabelle ab Juli 2026 (BGBl. 2026 I Nr. 80): 7/10 von 2.500,00 − 1.587,40 = 638,82
  it("nimmt den Betrag nach der Tabelle und höchstens die Restforderung", () => {
    expect(verteile([{}])).toEqual({ p0: 638_82 });
    expect(verteile([{ offen: 100_00 }])).toEqual({ p0: 100_00 });
    // Eine Unterhaltspflicht: 5/10 von 2.500,00 − 2.184,82
    expect(verteile([{ unterhaltspflichten: 1 }])).toEqual({ p0: 157_59 });
    expect(verteile([{}], { netto: 1500_00, bar: 1500_00 })).toEqual({});
  });

  it("bedient die Gläubiger in der Reihenfolge der Zustellung (§ 804 Abs. 3 ZPO)", () => {
    expect(verteile([{ zugestelltAm: "2026-09-01" }, { offen: 600_00 }])).toEqual({ p1: 600_00, p0: 38_82 });
    // Der zweite nimmt nur, was seine eigene Tabelle über das schon Verteilte hinaus lässt
    expect(verteile([{ offen: 100_00 }, { zugestelltAm: "2026-09-01", unterhaltspflichten: 1 }])).toEqual({ p0: 100_00, p1: 57_59 });
  });

  it("gibt Unterhalt zuerst das Mehr, das nur er erreicht (§ 850d, § 850e Nr. 4 ZPO)", () => {
    const unterhalt = { art: "unterhalt", freibetrag: 1200_00, zugestelltAm: "2026-09-01" } as const;
    // Erweitert pfändbar: 2.500 − 1.200 = 1.300, davon 638,82 auch für andere: 661,18 nur für den Unterhalt
    expect(verteile([{}, unterhalt])).toEqual({ p0: 638_82, p1: 661_18 });
    expect(verteile([{ offen: 200_00 }, unterhalt])).toEqual({ p0: 200_00, p1: 1100_00 });
    expect(verteile([{}, { ...unterhalt, offen: 500_00 }])).toEqual({ p0: 638_82, p1: 500_00 });
  });

  it("deckt den unpfändbaren Teil zuerst mit Sachbezügen (§ 850e Nr. 3 ZPO)", () => {
    // Dienstwagen für 600 €: pfändbar bleibt der Betrag aus 2.500 €, ausgezahlt werden sonst nur 1.900 €
    expect(verteile([{}], { bar: 1900_00 })).toEqual({ p0: 638_82 });
    expect(verteile([{}], { bar: 500_00 })).toEqual({ p0: 500_00 });
  });

  it("nimmt einen Betrag von Hand und verlangt ihn oder den Freibetrag beim Unterhalt", () => {
    expect(verteile([{ betrag: 250_00 }])).toEqual({ p0: 250_00 });
    expect(verteile([{ betrag: 250_00 }, { zugestelltAm: "2026-09-01" }])).toEqual({ p0: 250_00, p1: 388_82 });
    const ohne = pfaendungenImMonat([{ ...P, art: "unterhalt" }], LOHN, 2026, 10);
    expect(!ohne.ok && ohne.meldung).toContain("§ 850d ZPO");
    const frueher = pfaendungenImMonat([P], LOHN, 2025, 6);
    expect(!frueher.ok && frueher.meldung).toContain("nicht hinterlegt");
  });
});

const PERSON: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 3500_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "gesetzlich", zusatzbeitrag: 290 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: null, u2: 0 },
  minijob: { rvBefreit: false, pauschsteuer: false },
};
const bezug = (key: LohnartKey, betrag: number | null, menge: number | null = null, satz: number | null = null) => {
  const r = lohnposten(key, LOHNARTEN[key], { betrag, menge, satz }, 20_00);
  if (!r.ok) throw new Error(r.meldung);
  return r.posten;
};
const STAND = {
  jahresstand: {
    svTage: 270,
    arbeitslohn: 31500_00,
    freibetrag: 0,
    hinzurechnung: 0,
    beitragspflichtig: { kv: 31500_00, pv: 31500_00, rvAv: 31500_00 },
    einmalig: 0,
  },
};
function rechne(mehr: Partial<LohnabrechnungEingabe> = {}, person: Partial<LohnStammdaten> = {}) {
  const r = lohnabrechnung({ jahr: 2026, monat: 10, bundesland: "HB", ...mehr, stammdaten: { ...PERSON, ...person } });
  if (!r.ok) throw new Error(r.meldung);
  return r;
}
const gepfaendet = (r: ReturnType<typeof rechne>) => -r.bestandteile.filter((b) => b.lohnart === "pfaendung").reduce((s, b) => s + b.betrag, 0);
/** 7/10 von dem, was das auf 10 € abgerundete Netto über 1.587,40 € liegt */
const siebenZehntel = (netto: number) => Math.round(((Math.floor(netto / 1000) * 1000 - 1587_40) * 7) / 10);

describe("Pfändung in der Abrechnung", () => {
  it("zieht den Betrag nach dem Netto ab", () => {
    const [ohne, mit] = [rechne(), rechne({ pfaendungen: [P] })];
    expect(gepfaendet(mit)).toBe(siebenZehntel(ohne.netto));
    expect(mit.netto).toBe(ohne.netto);
    expect(mit.auszahlung).toBe(ohne.auszahlung - gepfaendet(mit));
    expect(mit.hinweise.join(" ")).toContain("Netto nach § 850e ZPO");
  });

  it("rechnet nach der Nettomethode: Unpfändbares mit dem Bruttobetrag weg, Steuern nur auf den Rest (BAG 10 AZR 59/12)", () => {
    // 300 € Überstunden zur Hälfte: maßgebend ist das Netto aus 3.650 €
    const ueberstunden = rechne({ posten: [bezug("ueberstunden", null, 15_00, 20_00)], pfaendungen: [P] });
    expect(gepfaendet(ueberstunden)).toBe(siebenZehntel(rechne({}, { monatsgehalt: 3650_00 }).netto));
    // Weihnachtsgeld bis 795 € (1.587,40 € auf 1.590 € aufgerundet, davon die Hälfte): von 1.000 € zählen 205 €
    const weihnachten = rechne({ posten: [bezug("weihnachtsgeld", 1000_00)], pfaendungen: [P], ...STAND });
    expect(gepfaendet(weihnachten)).toBe(siebenZehntel(rechne({ posten: [bezug("weihnachtsgeld", 205_00)], ...STAND }).netto));
    const urlaub = rechne({ posten: [bezug("urlaubsgeld", 800_00)], pfaendungen: [P], ...STAND });
    expect(gepfaendet(urlaub)).toBe(siebenZehntel(rechne().netto));
    // Steuerfreie Nachtzuschläge sind Erschwerniszulagen (BAG 10 AZR 859/16)
    const nacht = rechne({ posten: [bezug("nachtzuschlag", null, 40_00, 5_00)], pfaendungen: [P] });
    expect(gepfaendet(nacht)).toBe(siebenZehntel(rechne().netto));
  });

  it("lässt beim Unterhalt nur die Hälfte des Unpfändbaren frei (§ 850d Abs. 1 Satz 2 ZPO)", () => {
    const r = rechne({
      posten: [bezug("urlaubsgeld", 800_00)],
      pfaendungen: [{ ...P, art: "unterhalt", freibetrag: 1400_00 }],
      ...STAND,
    });
    expect(gepfaendet(r)).toBe(rechne({ posten: [bezug("urlaubsgeld", 400_00)], ...STAND }).netto - 1400_00);
  });

  it("nimmt vermögenswirksame Leistungen und Beiträge zur privaten Versicherung heraus", () => {
    const vwl = [
      { id: "v", institut: "Fonds", vertragsnummer: "", ab: "2026-01-01", bis: null, betrag: 40_00, arbeitgeber: 30_00, ruht: false, iban: "", zweck: "" },
    ];
    expect(gepfaendet(rechne({ pfaendungen: [P] }, { vwl }))).toBe(siebenZehntel(rechne().netto - 10_00));
    const kv = { art: "privat", basisbeitrag: 500_00, arbeitgeberzuschuss: 0, beitragKv: 600_00, beitragPv: 60_00 } as const;
    const privat = { kv, monatsgehalt: 7000_00 };
    const ohne = rechne({}, privat);
    const eigene = 660_00 - (ohne.sv.zuschuss!.kv + ohne.sv.zuschuss!.pv);
    const netto = ohne.netto - eigene;
    // Über 4.866,30 € ist alles pfändbar
    const erwartet = netto > 4866_30 ? siebenZehntel(4866_30) + netto - 4866_30 : siebenZehntel(netto);
    expect(gepfaendet(rechne({ pfaendungen: [P] }, privat))).toBe(erwartet);
  });

  it("geht vor der Verrechnung eines Vorschusses und steht als Verbindlichkeit in der Buchung", () => {
    const r = rechne({ pfaendungen: [{ ...P, offen: 300_00 }], vorschussOffen: 100_00 });
    const ohne = rechne();
    expect(r.auszahlung).toBe(ohne.auszahlung - 400_00);
    const b = lohnBuchung({ art: "beschaeftigt", ...r, svArbeitnehmer: r.sv.arbeitnehmer, svArbeitgeber: r.sv.arbeitgeber, pauschsteuer: 0 }, "SKR03", "gmbh");
    if (!b.ok) throw new Error(b.meldung);
    expect(b.lines).toContainEqual({ account: "1748", debit: 0, credit: 300_00, taxCode: null });
  });

  it("ändert die Einordnung im Übergangsbereich nicht", () => {
    const vwl = [
      { id: "v", institut: "Fonds", vertragsnummer: "", ab: "2026-01-01", bis: null, betrag: 40_00, arbeitgeber: 40_00, ruht: false, iban: "", zweck: "" },
    ];
    // 590 € Gehalt und 40 € vom Betrieb: ohne die Leistungen wäre es ein Minijob
    expect(rechne({ pfaendungen: [P] }, { monatsgehalt: 590_00, vwl }).ok).toBe(true);
  });
});
