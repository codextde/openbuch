import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type LohnsteuerEingabe, lohnsteuer } from "./index.ts";

/**
 * 221 Antworten der externen Schnittstelle des BMF-Steuerrechners für 2026, am 28.12.2026 abgerufen
 * (https://www.bmf-steuerrechner.de/interface/2026Version1.xhtml). Alle, deren Eingaben OpenBuch rechnet, müssen auf den
 * Cent stimmen; die übrigen (sonstige Bezüge, Versorgungsbezüge, Altersentlastungsbetrag, Vermögensbeteiligung) müssen
 * abgelehnt werden.
 */
interface Fall {
  id: string;
  note: string;
  eingabe: Record<string, number | string>;
  LSTLZZ: number;
  SOLZLZZ: number;
  BK: number;
}

const { faelle } = JSON.parse(readFileSync(new URL("../../test-fixtures/lohnsteuer/bmf-2026-abruf-221.json", import.meta.url), "utf8")) as { faelle: Fall[] };

const UNVERAENDERT = ["LZZ", "RE4", "STKL", "KRV", "ALV", "PKV", "PKPV", "PKPVAGZ", "PVS", "PVZ", "PVA", "R", "LZZFREIB", "LZZHINZU"] as const;
const ABGELEHNT = ["SONSTB", "MBV", "VBEZ", "ALTER1"] as const;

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

const unterstuetzt = (f: Fall) => ABGELEHNT.every((k) => !Number(f.eingabe[k] ?? 0));

describe("lohnsteuer 2026 gegen 221 Fälle des BMF-Steuerrechners", () => {
  it("rechnet 162 davon, mit Freibetrag, Hinzurechnungsbetrag und Faktor", () => {
    expect(faelle).toHaveLength(221);
    expect(faelle.filter(unterstuetzt)).toHaveLength(162);
    for (const k of ["LZZFREIB", "LZZHINZU", "f", "PKPVAGZ", "KRV"])
      expect(
        faelle.filter(unterstuetzt).some((f) => Number(f.eingabe[k] ?? 0) > 0),
        k,
      ).toBe(true);
  });

  it.each(faelle.filter(unterstuetzt).map((f) => [`${f.id} ${f.note}`, f] as const))("%s", (_, f) => {
    expect(lohnsteuer(2026, eingabe(f))).toEqual({ ok: true, LSTLZZ: f.LSTLZZ, SOLZLZZ: f.SOLZLZZ, BK: f.BK });
    // Ab Januar 2027 gilt derselbe Programmablaufplan
    expect(lohnsteuer(2027, eingabe(f))).toEqual(lohnsteuer(2026, eingabe(f)));
  });

  it.each(faelle.filter((f) => !unterstuetzt(f)).map((f) => [`${f.id} ${f.note}`, f] as const))("lehnt ab: %s", (_, f) => {
    expect(lohnsteuer(2026, eingabe(f))).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });
});
