import type { FiktivesEntgelt } from "../kurzarbeit/typen.ts";
import type { BasisPoints, Cents } from "../money.ts";
import { anteilig, beitrag } from "./rechnen.ts";
import type { Beschaeftigt } from "./typen.ts";
import { plus, versicherung, type Zweige } from "./versicherung.ts";
import type { SvWerteVoll } from "./werte-beschaeftigt.ts";

/* Beiträge bei Kurzarbeit, die der Betrieb allein trägt: aus dem fiktiven Entgelt und aus Feiertagslohn in Höhe des Kurzarbeitergeldes */

export interface Bemessung {
  kv: Cents;
  pv: Cents;
  rvAv: Cents;
}

export const kvSatz = (e: Beschaeftigt, w: SvWerteVoll): BasisPoints => (versicherung(e).kv === "ermaessigt" ? w.kvErmaessigt : w.kv);

/** Fiktives Entgelt bei Kurzarbeit, soweit das gezahlte die Grenzen noch nicht ausschöpft; im Teilmonat anteilig */
export function fiktiveBemessung(e: Beschaeftigt, laufend: Bemessung, w: SvWerteVoll): Bemessung {
  const bis = (grenze: Cents, gezahlt: Cents) => Math.min(e.fiktiv ?? 0, Math.max(anteilig(grenze, e.svTage ?? 30) - gezahlt, 0));
  return { kv: bis(w.bbgKv, laufend.kv), pv: bis(w.bbgPv, laufend.pv), rvAv: bis(w.bbgRvAv, laufend.rvAv) };
}

/**
 * Beiträge aus dem fiktiven Entgelt trägt der Arbeitgeber allein, auch den Zusatzbeitrag (§ 249 Abs. 2 SGB V, § 168 Abs. 1 Nr. 1a SGB VI,
 * § 58 Abs. 1 Satz 2 SGB XI); für freiwillig Versicherte ist es der Zuschuss in gleicher Höhe (§ 257 Abs. 1 SGB V). Der halbe Satz wird
 * gerundet und verdoppelt (§ 2 Abs. 1 BVV). Ohne Arbeitslosenversicherung, weil Kurzarbeitergeld kein Entgelt ist, und ohne Zuschlag für
 * Kinderlose, den die Bundesagentur pauschal zahlt (§ 60 Abs. 7 SGB XI).
 *
 * Privat Versicherte bekommen den vollen Beitrag als Zuschuss, mit dem durchschnittlichen Zusatzbeitrag und höchstens so viel, wie sie
 * zahlen (§ 257 Abs. 2 Satz 4 SGB V, § 61 Abs. 2 Satz 3 SGB XI; Hinweise Kug der Bundesagentur 12/2025, Nr. 16.4).
 */
export function fiktiveBeitraege(b: Bemessung, e: Beschaeftigt, w: SvWerteVoll): FiktivesEntgelt {
  const allein = (basis: Cents, satz: BasisPoints): Cents => 2 * beitrag(basis, satz, 2);
  const rv = allein(b.rvAv, w.rv);
  const werte = { kv: b.kv, pv: b.pv, rv: b.rvAv };
  if (e.kv.art === "privat") {
    const hoechstens = (betrag: Cents, gezahlt: Cents) => Math.min(betrag, anteilig(gezahlt, e.svTage ?? 30));
    return {
      ...werte,
      beitraege: { kv: 0, kvZusatz: 0, pv: 0, rv },
      zuschuss: {
        kv: hoechstens(beitrag(b.kv, kvSatz(e, w)) + beitrag(b.kv, w.kvZusatzDurchschnitt), e.kv.beitragKv),
        pv: hoechstens(beitrag(b.pv, w.pv), e.kv.beitragPv),
      },
    };
  }
  return { ...werte, beitraege: { kv: allein(b.kv, kvSatz(e, w)), kvZusatz: allein(b.kv, e.kv.zusatzbeitrag), pv: allein(b.pv, w.pv), rv } };
}

/** Laufende Anteile mit den Beiträgen aus dem fiktiven Entgelt */
export const mitFiktivem = (l: Zweige, f: FiktivesEntgelt["beitraege"]): Zweige => ({
  av: l.av,
  kv: plus(l.kv, { an: 0, ag: f.kv }),
  kvZusatz: plus(l.kvZusatz, { an: 0, ag: f.kvZusatz }),
  pv: plus(l.pv, { an: 0, ag: f.pv }),
  rv: plus(l.rv, { an: 0, ag: f.rv }),
});

/** Aus Feiertagslohn in Höhe des Kurzarbeitergeldes trägt der Betrieb alle Beiträge (TK, Beratungsblatt Kurzarbeitergeld 01/2027, 5.4): der Anteil der Person kommt nur aus dem übrigen Lohn */
export function mitFeiertagslohn(alle: Zweige, ohne: Zweige): Zweige {
  const zweig = (k: keyof Zweige) => ({ an: ohne[k].an, ag: alle[k].an + alle[k].ag - ohne[k].an });
  return { kv: zweig("kv"), kvZusatz: zweig("kvZusatz"), pv: zweig("pv"), rv: zweig("rv"), av: zweig("av") };
}
