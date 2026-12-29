import {
  addDays,
  type BwaForm,
  form43,
  form43Summen,
  form01Summen,
  type Form01Werte,
  type Form43Werte,
  monatsendeVon,
  planMonate,
  type Zeitraum,
} from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import { anlagenFuerBwa } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrDerFirma } from "../stammdaten/index.ts";
import { anteile } from "./bwa.ts";
import { form01Werte } from "./bwa-form01.ts";
import { bwaGewinnermittlung } from "./bwa-gewinnermittlung.ts";

/** Ein Wirtschaftsjahr in Kalendermonaten und die Form seiner BWA */
export interface BwaJahresmonate {
  jahr: number;
  form: BwaForm;
  zeitraum: Zeitraum;
  monate: Zeitraum[];
}

/** Die BWA eines Wirtschaftsjahres Monat für Monat, mit denselben Beträgen wie ihre Seite */
export interface BwaMonate extends BwaJahresmonate {
  /** Je Monat die Werte aller Zeilen und Summen der Form */
  werte: Readonly<Record<string, number>>[];
}

export async function bwaJahresmonate(jahr: number, q: Db | Tx = db): Promise<BwaJahresmonate> {
  const company = await loadCompany(q);
  const { von, bis } = wirtschaftsjahrDerFirma(company, jahr);
  const zeitraum = { von, bis };
  const { kapitalgesellschaft } = bwaGewinnermittlung(company, zeitraum, "keiner");
  const monate = planMonate(zeitraum).map((erster, i) => ({ von: i === 0 ? von : erster, bis: monatsendeVon(erster) }));
  return { jahr, form: kapitalgesellschaft ? "form01" : "form43", zeitraum, monate };
}

export async function bwaMonate(jahr: number, q: Db | Tx = db): Promise<BwaMonate> {
  const im = await bwaJahresmonate(jahr, q);
  if (im.form === "form01") {
    const werte = await form01Werte(im.monate, q, await anlagenFuerBwa([jahr], q));
    return { ...im, werte: werte.map((w) => w!) };
  }
  const alle = await anteile([im.zeitraum], q);
  return { ...im, werte: im.monate.map((m) => form43(alle, m)) };
}

/** Summe mehrerer Monate; die Zwischensummen rechnet die Form neu */
export function bwaSumme(form: BwaForm, werte: readonly Readonly<Record<string, number>>[]): Readonly<Record<string, number>> {
  const summe: Record<string, number> = {};
  for (const monat of werte) for (const [key, betrag] of Object.entries(monat)) summe[key] = (summe[key] ?? 0) + betrag;
  return form === "form01" ? form01Summen(summe as Form01Werte) : form43Summen(summe as Form43Werte);
}

/** Die Monate bis `heute`: Künftige enthalten nur geplante Abschreibungen */
export const monateBis = ({ monate }: Pick<BwaJahresmonate, "monate">, heute: string): number => monate.filter((m) => m.von < addDays(heute, 1)).length;
