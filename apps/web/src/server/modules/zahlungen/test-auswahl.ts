import { skontoOffer } from "@haben/core";
import type { Zahlungszeile } from "./index.ts";

/** Die Auswahl, wie der Browser sie schickt: IBAN und Betrag stehen so in der Liste; was dort fehlt, ist nicht mehr offen */
export function auswahlAus(zeilen: readonly Zahlungszeile[], keys: readonly string[], skontoAm?: string) {
  return keys.map((key) => {
    const z = zeilen.find((x) => x.key === key);
    const abzug = skontoAm && z?.beleg?.documentDate ? (skontoOffer(z.beleg.skontoTerms, z.beleg.documentDate, skontoAm, z.beleg.offen)?.amount ?? 0) : 0;
    return { key, skonto: skontoAm !== undefined, iban: z?.iban ?? "DE02120300000000202051", betrag: (z?.betrag ?? 1) - abzug };
  });
}
