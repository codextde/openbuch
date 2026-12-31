import { anteilig, beitrag } from "./rechnen.ts";
import { KEINE, type Kurzfristig, mitSummen, type SvBeitraege } from "./typen.ts";
import type { SvWerteVoll } from "./werte-beschaeftigt.ts";

/**
 * Kurzfristig Beschäftigte sind in allen Zweigen frei (§ 7 Abs. 1 SGB V, § 5 Abs. 2 SGB VI, § 27 Abs. 2 SGB III). Der Arbeitgeber
 * zahlt nur die Umlagen an die Minijob-Zentrale: U2 und Insolvenzgeld immer, U1 nur, wenn die Beschäftigung länger als vier Wochen
 * dauert, denn vorher gibt es keine Entgeltfortzahlung (§ 3 Abs. 3 EFZG; Geringfügigkeits-Richtlinien 2026, G).
 */
export function kurzfristig(e: Kurzfristig, w: SvWerteVoll): SvBeitraege {
  const grenze = anteilig(w.bbgRvAv, e.svTage ?? 30);
  const laufend = Math.min(e.entgelt, grenze);
  const gesamt = Math.min(e.entgelt + (e.einmalzahlung?.betrag ?? 0), grenze);
  return mitSummen({
    personengruppe: "kurzfristig",
    bemessung: { kvPv: 0, rvAv: 0, arbeitnehmer: null },
    kv: KEINE,
    kvZusatz: KEINE,
    pv: KEINE,
    rv: KEINE,
    av: KEINE,
    umlagen: { u1: e.u1 ? beitrag(laufend, w.minijobU1) : 0, u2: beitrag(laufend, w.minijobU2), insolvenzgeld: beitrag(gesamt, w.insolvenzgeld) },
    pauschsteuer: 0,
  });
}
