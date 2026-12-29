import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type LohnsteuerEingabe, lohnsteuer, lohnsteuerSonstigerBezug } from "./index.ts";

/**
 * 221 Antworten der externen Schnittstelle des BMF-Steuerrechners für 2026, am 28.12.2026 abgerufen
 * (https://www.bmf-steuerrechner.de/interface/2026Version1.xhtml). Alle, deren Eingaben OpenBuch rechnet, müssen auf den
 * Cent stimmen; die drei mit Versorgungsbezügen oder Vermögensbeteiligung müssen abgelehnt werden.
 */
interface Fall {
  id: string;
  note: string;
  eingabe: Record<string, number | string>;
  LSTLZZ: number;
  SOLZLZZ: number;
  BK: number;
  /** Nur in Fällen mit sonstigem Bezug */
  STS?: number;
  SOLZS?: number;
  BKS?: number;
}

const { faelle } = JSON.parse(readFileSync(new URL("../../test-fixtures/lohnsteuer/bmf-2026-abruf-221.json", import.meta.url), "utf8")) as { faelle: Fall[] };

const UNVERAENDERT = ["LZZ", "RE4", "STKL", "KRV", "ALV", "PKV", "PKPV", "PKPVAGZ", "PVS", "PVZ", "PVA", "R", "LZZFREIB", "LZZHINZU", "ALTER1", "AJAHR"];
const ABGELEHNT = ["MBV", "VBEZ"];

/** Die Schnittstelle nimmt KVZ in Prozent, ZKF und f als Dezimalzahl; OpenBuch Basispunkte und Tausendstel */
function eingabe({ eingabe: e }: Fall): LohnsteuerEingabe {
  const zahlen = Object.fromEntries([...UNVERAENDERT, ...ABGELEHNT].filter((k) => e[k] !== undefined).map((k) => [k, Number(e[k])]));
  return {
    ...(zahlen as unknown as LohnsteuerEingabe),
    KVZ: Math.round(Number(e.KVZ ?? 0) * 100),
    ZKF: Math.round(Number(e.ZKF ?? 0) * 1000),
    f: Number(e.af ?? 0) === 1 ? Math.round(Number(e.f) * 1000) : 1000,
  };
}

const zahl = (f: Fall, k: string) => Number(f.eingabe[k] ?? 0);
const bezug = (f: Fall) => ({
  SONSTB: zahl(f, "SONSTB"),
  SONSTENT: zahl(f, "SONSTENT"),
  JRE4: zahl(f, "JRE4"),
  JFREIB: zahl(f, "JFREIB"),
  JHINZU: zahl(f, "JHINZU"),
});
const unterstuetzt = (f: Fall) => ABGELEHNT.every((k) => !zahl(f, k));
const benannt = (liste: Fall[]) => liste.map((f) => [`${f.id} ${f.note}`, f] as const);

describe("lohnsteuer 2026 gegen 221 Fälle des BMF-Steuerrechners", () => {
  it("rechnet 218 davon, 54 mit sonstigem Bezug", () => {
    expect(faelle).toHaveLength(221);
    expect(faelle.filter(unterstuetzt)).toHaveLength(218);
    expect(faelle.filter((f) => unterstuetzt(f) && zahl(f, "SONSTB") > 0)).toHaveLength(54);
    for (const k of ["LZZFREIB", "LZZHINZU", "f", "PKPVAGZ", "KRV", "ALTER1", "JFREIB", "JHINZU", "SONSTENT"])
      expect(
        faelle.filter(unterstuetzt).some((f) => zahl(f, k) > 0),
        k,
      ).toBe(true);
  });

  it.each(benannt(faelle.filter(unterstuetzt)))("%s", (_, f) => {
    expect(lohnsteuer(2026, eingabe(f))).toEqual({ ok: true, LSTLZZ: f.LSTLZZ, SOLZLZZ: f.SOLZLZZ, BK: f.BK });
    expect(lohnsteuerSonstigerBezug(2026, eingabe(f), bezug(f))).toEqual({ ok: true, STS: f.STS ?? 0, SOLZS: f.SOLZS ?? 0, BKS: f.BKS ?? 0 });
    // Ab Januar 2027 gilt derselbe Programmablaufplan
    expect(lohnsteuer(2027, eingabe(f))).toEqual(lohnsteuer(2026, eingabe(f)));
  });

  it.each(benannt(faelle.filter((f) => !unterstuetzt(f))))("lehnt ab: %s", (_, f) => {
    expect(lohnsteuer(2026, eingabe(f))).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });

  it("rechnet sonstige Bezüge und den Altersentlastungsbetrag für 2025 nicht", () => {
    const f = faelle.find((x) => zahl(x, "SONSTB") > 0)!;
    expect(lohnsteuerSonstigerBezug(2025, eingabe(f), bezug(f))).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
    expect(lohnsteuer(2025, { ...eingabe(f), ALTER1: 1, AJAHR: 2025 })).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });
});
