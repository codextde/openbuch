import { type EuRechnung, istOss, ossGiltAm } from "@haben/core";
import { type Db, db, type Tx } from "../../db/index.ts";
import { ladeOssWechsel } from "../stammdaten/index.ts";
import { euRechnungen } from "./eu-schwelle.ts";

/** Rechnung über Ware oder Digitales an einen Privatkunden ohne die Steuer des Ziellands, obwohl sie am Leistungstag gilt */
export type OssDeutscheSteuer = Pick<EuRechnung, "id" | "nummer" | "kunde" | "land" | "leistungstag" | "netto" | "ohneErsatz"> & {
  /** Weist deutsche Umsatzsteuer aus und schuldet sie bis zur Berichtigung (§ 14c Abs. 1 UStG) */
  deutscheSteuer: boolean;
};

/**
 * Festgeschriebene Rechnungen, die nach dem Wechsel noch mit deutscher Steuer oder als „EU: Sonstige“ stehen, meist weil der Wechsel erst
 * danach eingetragen wurde; die ältesten zuerst. Stornierte und ganz korrigierte zählen nicht.
 */
export async function ossMitDeutscherSteuer(q: Db | Tx = db): Promise<OssDeutscheSteuer[]> {
  const wechsel = await ladeOssWechsel(q);
  const erster = wechsel.find((w) => w.verfahren === "zielland");
  if (!erster) return [];
  return (await euRechnungen(erster.ab, "9999-12-31", q))
    .filter((r) => r.einordnung === "schwelle" && !istOss(r.taxTreatment) && ossGiltAm(wechsel, r.leistungstag))
    .toSorted((a, b) => a.leistungstag.localeCompare(b.leistungstag) || a.nummer.localeCompare(b.nummer, "de", { numeric: true }))
    .map(({ id, nummer, kunde, land, leistungstag, netto, ohneErsatz, taxTreatment }) => ({
      id,
      nummer,
      kunde,
      land,
      leistungstag,
      netto,
      ohneErsatz,
      deutscheSteuer: taxTreatment === "regulaer",
    }));
}
