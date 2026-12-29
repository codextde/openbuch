import { type BwaForm, type Cents, wirtschaftsjahrZu, type Zeitraum } from "@haben/core";
import type { EntwicklungAnsicht } from "../../../lib/geschaeftsentwicklung.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { bwaJahresmonate, bwaMonate, monateBis } from "./bwa-monate.ts";
import { type ErfolgNach, erfolgJeBuchung } from "./journal-erfolg.ts";
import { euerForYear } from "./reports.ts";

export interface Geschaeftsentwicklung {
  jahr: number;
  form: BwaForm;
  /** Erster Monat des Wirtschaftsjahres, 1–12 */
  beginnMonat: number;
  ansicht: EntwicklungAnsicht;
  /** Je Kalendermonat, Januar zuerst */
  einnahmen: Cents[];
  ausgaben: Cents[];
  /** Letzter Tag, der zählt: heute, im vergangenen Jahr dessen Ende */
  bis: string;
}

const leer = () => Array.from({ length: 12 }, () => 0);
const monatsIndex = (datum: string) => Number(datum.slice(5, 7)) - 1;

async function ausJournal(zeitraum: Zeitraum, jahr: number, nach: ErfolgNach, brutto: boolean) {
  const einnahmen = leer();
  const ausgaben = leer();
  for (const e of await erfolgJeBuchung(zeitraum, nach, [jahr])) {
    einnahmen[monatsIndex(e.tag)]! += e.ertrag + (brutto ? e.steuerErtrag : 0);
    ausgaben[monatsIndex(e.tag)]! += e.aufwand + (brutto ? e.steuerAufwand : 0);
  }
  return { einnahmen, ausgaben };
}

/** Einnahmen und Ausgaben je Monat für die Übersicht, bis heute; `versatz` 0 = laufendes Wirtschaftsjahr, 1 = das davor */
export async function geschaeftsentwicklung(ansicht: EntwicklungAnsicht, versatz: 0 | 1, heute: string): Promise<Geschaeftsentwicklung> {
  const company = await loadCompany();
  const einstellung = wirtschaftsjahrEinstellung(company);
  const jahr = wirtschaftsjahrZu(heute, einstellung).jahr - versatz;
  const im = await bwaJahresmonate(jahr);
  const bis = im.zeitraum.bis < heute ? im.zeitraum.bis : heute;
  const gemeinsam = { jahr, form: im.form, beginnMonat: einstellung.beginnMonat, ansicht, bis };
  const gezaehlt = im.monate.slice(0, monateBis(im, heute));
  const nurGezaehlt = (werte: Cents[]) => werte.map((wert, i) => (gezaehlt.some((m) => monatsIndex(m.von) === i) ? wert : 0));

  if (ansicht === "zahlung-netto") {
    const { monthly } = await euerForYear(jahr);
    return { ...gemeinsam, einnahmen: nurGezaehlt(monthly.einnahmen), ausgaben: nurGezaehlt(monthly.ausgaben) };
  }
  if (ansicht !== "bwa") {
    const [nach, steuer] = ansicht.split("-") as [ErfolgNach, "netto" | "brutto"];
    const { einnahmen, ausgaben } = await ausJournal(im.zeitraum, jahr, nach, steuer === "brutto");
    return { ...gemeinsam, einnahmen: nurGezaehlt(einnahmen), ausgaben: nurGezaehlt(ausgaben) };
  }
  const { werte } = await bwaMonate(jahr);
  const einnahmen = leer();
  const ausgaben = leer();
  for (const [i, monat] of gezaehlt.entries()) {
    const w = werte[i]!;
    const ein = im.form === "form43" ? w.summeEinnahmen! : w.gesamtleistung! + w.sonstigeErloese! + w.neutralerErtrag!;
    einnahmen[monatsIndex(monat.von)]! += ein;
    ausgaben[monatsIndex(monat.von)]! += ein - (im.form === "form43" ? w.ergebnis! : w.vorlaeufigesErgebnis!);
  }
  return { ...gemeinsam, einnahmen, ausgaben };
}
