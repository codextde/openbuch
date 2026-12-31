import { describe, expect, it } from "vitest";
import { lohnabrechnung, type LohnStammdaten } from "../lohnabrechnung/index.ts";
import { lohnsteuerbescheinigung, type LstbAbrechnung, type LstbWerte, lstbWerteGleich } from "../lohnsteuerbescheinigung.ts";

/*
 * Einzelheiten, die nur die LSTMitteilung braucht (KONSENS-Mitteilung LST auf esteuer.de): jeder Stand der Beiträge zur privaten
 * Versicherung im Jahr (Abschnitt 3.2.5.1.1) und ab 2027 die Aktivrente je Monat (Abschnitt 3.2.5.2.2).
 */

const PRIVAT: LohnStammdaten = {
  art: "beschaeftigt",
  monatsgehalt: 7200_00,
  eintritt: "2024-01-01",
  austritt: null,
  steuerklasse: 1,
  faktor: 1000,
  kinderfreibetraege: 0,
  konfession: null,
  kv: { art: "privat", basisbeitrag: 600_00, arbeitgeberzuschuss: 0, beitragKv: 700_00, beitragPv: 60_00 },
  pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
  umlagen: { u1: 160, u2: 44 },
  minijob: { rvBefreit: false, pauschsteuer: true },
};

function werte(jahr: number, stand: (monat: number) => LohnStammdaten, aktivrente?: (monat: number) => number): LstbWerte {
  const abrechnungen = Array.from({ length: 12 }, (_, i): LstbAbrechnung => {
    const monat = i + 1;
    const r = lohnabrechnung({ jahr, monat, bundesland: "HB", stammdaten: stand(monat) });
    if (!r.ok) throw new Error(r.meldung);
    const frei = aktivrente?.(monat) ?? 0;
    return { ...r, monat, zahltag: `${jahr}-${String(monat).padStart(2, "0")}-28`, stammdaten: stand(monat), ...(frei ? { aktivrente: frei } : {}) };
  });
  const b = lohnsteuerbescheinigung({ jahr, eintritt: PRIVAT.eintritt, austritt: null, abrechnungen, entwuerfe: [], heute: `${jahr + 1}-01-05` });
  if (b.status !== "bereit") throw new Error(b.meldung);
  return b.werte;
}

describe("Angaben für die LSTMitteilung", () => {
  it("Beitrag zur privaten Versicherung ändert sich im Juli: zwei Stände, die Merkmale der Steuer bleiben einer", () => {
    const ab7 = { ...PRIVAT, kv: { ...PRIVAT.kv, basisbeitrag: 640_00, beitragKv: 750_00 } } as LohnStammdaten;
    const w = werte(2026, (m) => (m < 7 ? PRIVAT : ab7));
    expect(w.merkmale).toHaveLength(1);
    expect(w.pkvVerlauf).toEqual([
      { gueltigAb: "2026-01-01", basisbeitrag: 600_00, zuschussbeitrag: 760_00 },
      { gueltigAb: "2026-07-01", basisbeitrag: 640_00, zuschussbeitrag: 810_00 },
    ]);
    expect(werte(2026, () => PRIVAT)).not.toHaveProperty("pkvVerlauf");
  });

  it("Aktivrente je Monat erst ab 2027; die Summe ist die Zeile 16c", () => {
    const frei = (m: number) => (m < 11 ? 0 : 2000_00);
    expect(werte(2026, () => PRIVAT, frei)).not.toHaveProperty("aktivrenteMonate");
    expect(werte(2027, () => PRIVAT, frei)).toMatchObject({ aktivrente: 4000_00, aktivrenteMonate: { 11: 2000_00, 12: 2000_00 } });
  });

  it("ein älterer Vermerk ohne diese Angaben wird nicht zur Korrektur, andere Beiträge schon", () => {
    const { pkvVerlauf, ...alt } = werte(2026, (m) => (m < 7 ? PRIVAT : { ...PRIVAT, kv: { ...PRIVAT.kv, basisbeitrag: 640_00 } as LohnStammdaten["kv"] }));
    expect(pkvVerlauf).toHaveLength(2);
    expect(lstbWerteGleich({ ...alt, pkvVerlauf: pkvVerlauf! }, alt)).toBe(true);
    expect(lstbWerteGleich({ ...alt, pkvVerlauf: pkvVerlauf! }, { ...alt, pkvVerlauf: [] })).toBe(false);
    expect(lstbWerteGleich({ ...alt, pkvVerlauf: pkvVerlauf! }, { ...alt, lohnsteuer: 1 })).toBe(false);
  });
});
