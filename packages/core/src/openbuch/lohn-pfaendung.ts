import type { Bestandteil } from "../lohnabrechnung/typen.ts";
import { istZuschlag, type Lohnposten, mitFreigrenzen } from "../lohnarten.ts";
import { type Cents, formatEuro } from "../money.ts";
import { pfaendungsfrei, pfaendungsgrundbetrag } from "../pfaendung.ts";

/*
 * Lohnpfändung: was vom Lohn an Gläubiger geht (§§ 850 bis 850e ZPO).
 *
 * - Maßgebend ist das Netto nach der Nettomethode (BAG vom 17.4.2013, 10 AZR 59/12): Unpfändbare Bezüge nach § 850a ZPO bleiben mit
 *   ihrem Bruttobetrag außen vor, Steuern und Beiträge zählen nur auf den Rest (§ 850e Nr. 1 ZPO).
 * - Zuschläge für Nacht, Sonntag und Feiertag sind Erschwerniszulagen, soweit § 3b EStG sie steuerfrei stellt (BAG vom 23.8.2017, 10 AZR 859/16).
 * - Vermögenswirksame Leistungen sind nicht übertragbar (§ 2 Abs. 7 Satz 2 des 5. VermBG) und damit unpfändbar (§ 851 Abs. 1 ZPO).
 * - Sachbezüge zählen mit und decken den unpfändbaren Teil zuerst (§ 850e Nr. 3 ZPO).
 * - Unterhalt pfändet über die Tabelle hinaus bis zum Freibetrag des Gerichts (§ 850d ZPO), zuerst aus diesem Mehr (§ 850e Nr. 4 ZPO).
 * - Es gilt die Reihenfolge der Zustellung (§ 804 Abs. 3 ZPO), bei einer Abtretung der Tag des Vertrags.
 */

export const PFAENDUNG_ARTEN = {
  pfaendung: "Pfändung",
  unterhalt: "Pfändung wegen Unterhalt",
  abtretung: "Lohnabtretung",
  insolvenz: "Insolvenzverfahren",
} as const;
export type PfaendungArt = keyof typeof PFAENDUNG_ARTEN;

export interface LohnPfaendung {
  id: string;
  art: PfaendungArt;
  glaeubiger: string;
  /** Tag der Zustellung, bestimmt den Rang */
  zugestelltAm: string;
  unterhaltspflichten: number;
  /** Vom Gericht festgesetzter Betrag, der der Person bleibt (§§ 850d, 850f ZPO) */
  freibetrag: Cents | null;
  /** Von Hand festgelegter Betrag im Monat statt der Rechnung */
  betrag: Cents | null;
  /** Restforderung vor diesem Monat; null ohne Grenze, etwa in der Insolvenz */
  offen: Cents | null;
}

export const PFAENDUNG_LOHNART = "pfaendung";

/** Unpfändbarer Betrag eines Bezugs (§ 850a ZPO); wegen Unterhalts ist er bei Nr. 1, 2 und 4 nur halb so hoch (§ 850d Abs. 1 Satz 2) */
function unpfaendbar(p: Lohnposten, weihnachtsgeld: Cents, unterhalt: boolean): Cents {
  const teil = unterhalt ? 0.5 : 1;
  if (p.lohnart === "ueberstunden" || p.lohnart === "ueberstundenzuschlag") return Math.round((p.betrag * teil) / 2);
  if (p.lohnart === "urlaubsgeld" || p.lohnart === "jubilaeum") return Math.round(p.betrag * teil);
  if (p.lohnart === "weihnachtsgeld") return Math.round(Math.min(p.betrag, weihnachtsgeld) * teil);
  return istZuschlag(p.lohnart) && p.steuer === "frei" ? p.betrag : 0;
}

/** Höchstens so viel Weihnachtsgeld ist unpfändbar: die Hälfte des auf 10 € aufgerundeten Freibetrags (§ 850a Nr. 4 ZPO) */
const weihnachtsgeldFrei = (jahr: number, monat: number): Cents => Math.ceil((pfaendungsgrundbetrag(jahr, monat) ?? 0) / 10_00) * 5_00;

/** Bezüge ohne die unpfändbaren und deren Summe */
export function ohneUnpfaendbares(posten: readonly Lohnposten[], jahr: number, monat: number, unterhalt: boolean): { posten: Lohnposten[]; summe: Cents } {
  const weihnachtsgeld = weihnachtsgeldFrei(jahr, monat);
  const teile = mitFreigrenzen(posten).posten.map((p) => ({ p, frei: unpfaendbar(p, weihnachtsgeld, unterhalt) }));
  return {
    posten: teile.filter(({ p, frei }) => p.betrag !== frei || frei === 0).map(({ p, frei }) => ({ ...p, betrag: p.betrag - frei })),
    summe: teile.reduce((s, t) => s + t.frei, 0),
  };
}

export interface PfaendbarerLohn {
  /** Netto nach § 850e ZPO mit Sachbezügen, für die Tabelle und für Unterhalt */
  netto: Cents;
  nettoUnterhalt: Cents;
  /** Was in Geld auszuzahlen wäre */
  bar: Cents;
  /** Unpfändbare Bezüge, die nicht mitzählen */
  unpfaendbar: Cents;
}

/** Nur gegenüber Unterhalt sind Überstunden, Urlaubs- und Weihnachtsgeld zur Hälfte mitzurechnen (§ 850d Abs. 1 Satz 2 ZPO) */
const nettoFuer = (p: LohnPfaendung, lohn: PfaendbarerLohn): Cents => (p.art === "unterhalt" && p.freibetrag !== null ? lohn.nettoUnterhalt : lohn.netto);

const reihe = (a: LohnPfaendung, b: LohnPfaendung) => a.zugestelltAm.localeCompare(b.zugestelltAm);

export function pfaendungFehler(p: Pick<LohnPfaendung, "art" | "glaeubiger" | "freibetrag" | "betrag">): string | null {
  if (p.art === "unterhalt" && p.freibetrag === null && p.betrag === null)
    return `${p.glaeubiger}: Bei Unterhalt gilt nicht die Tabelle. Trag den Betrag ein, der der Person nach dem Beschluss bleibt (§ 850d ZPO)`;
  return null;
}

const abzug = (p: LohnPfaendung, betrag: Cents): Bestandteil => ({
  bezeichnung: `${PFAENDUNG_ARTEN[p.art]} ${p.glaeubiger}`.trim(),
  betrag: -betrag,
  laufend: true,
  steuerpflichtig: false,
  pauschalBesteuert: false,
  svPflichtig: false,
  gesamtbrutto: false,
  lohnart: PFAENDUNG_LOHNART,
  wirkung: "netto",
  dritte: { id: p.id, betrag },
});

/** Verteilt den pfändbaren Lohn eines Monats auf die Gläubiger */
export function pfaendungenImMonat(
  pfaendungen: readonly LohnPfaendung[],
  lohn: PfaendbarerLohn,
  jahr: number,
  monat: number,
): { ok: true; posten: Bestandteil[]; hinweise: string[] } | { ok: false; meldung: string } {
  if (pfaendungen.length === 0) return { ok: true, posten: [], hinweise: [] };
  const ungueltig = pfaendungen.map(pfaendungFehler).find((f) => f !== null);
  if (ungueltig) return { ok: false, meldung: `${ungueltig}.` };
  if (pfaendungsgrundbetrag(jahr, monat) === null)
    return { ok: false, meldung: "Für diesen Monat sind die Pfändungsfreigrenzen nicht hinterlegt (§ 850c ZPO)." };
  const nachTabelle = (p: LohnPfaendung) => Math.max(lohn.netto - pfaendungsfrei(lohn.netto, p.unterhaltspflichten, jahr, monat)!, 0);
  // let: Was nach jeder Pfändung bar übrig ist
  let bar = Math.max(lohn.bar, 0);
  // let: Aus der Tabelle und aus dem Mehr, das nur Unterhalt erreicht, schon verteilt; jede Pfändung nimmt davon
  let [verteilt, vorrechtVerteilt] = [0, 0];
  const posten: Bestandteil[] = [];
  const hinweise: string[] = [];
  for (const p of [...pfaendungen].sort(reihe)) {
    const offen = p.offen ?? Number.MAX_SAFE_INTEGER;
    const tabelle = nachTabelle(p);
    const erweitert = p.freibetrag === null ? tabelle : Math.max(nettoFuer(p, lohn) - p.freibetrag, 0);
    const vorrecht = Math.min(Math.max(erweitert - tabelle - vorrechtVerteilt, 0), offen, bar);
    const gemeinsam = Math.min(Math.max(Math.min(tabelle, erweitert) - verteilt, 0), offen - vorrecht, bar - vorrecht);
    const betrag = p.betrag === null ? vorrecht + gemeinsam : Math.min(p.betrag, offen, bar);
    if (p.betrag === null) vorrechtVerteilt += vorrecht;
    verteilt += p.betrag === null ? gemeinsam : betrag;
    bar -= betrag;
    if (betrag > 0) posten.push(abzug(p, betrag));
    hinweise.push(erklaerung(p, lohn, tabelle, betrag));
  }
  return { ok: true, posten, hinweise };
}

function erklaerung(p: LohnPfaendung, lohn: PfaendbarerLohn, tabelle: Cents, betrag: Cents): string {
  const wer = `${PFAENDUNG_ARTEN[p.art]} ${p.glaeubiger}`.trim();
  const rest = p.offen === null ? "" : `, offen bleiben ${formatEuro(p.offen - betrag)}`;
  if (p.betrag !== null)
    return `${wer}: ${formatEuro(betrag)} von Hand festgelegt${rest}. Nach der Tabelle zu § 850c ZPO wären ${formatEuro(tabelle)} pfändbar.`;
  const netto = nettoFuer(p, lohn);
  const ohne = lohn.unpfaendbar > 0 ? ` ohne unpfändbare Bezüge von ${formatEuro(lohn.unpfaendbar)} (§ 850a ZPO)` : "";
  const grenze =
    p.freibetrag === null
      ? `mit ${p.unterhaltspflichten === 1 ? "einer Unterhaltspflicht" : p.unterhaltspflichten === 0 ? "keiner Unterhaltspflicht" : `${p.unterhaltspflichten} Unterhaltspflichten`} sind davon ${formatEuro(tabelle)} pfändbar (§ 850c ZPO)`
      : `der Person bleiben ${formatEuro(p.freibetrag)} nach dem Beschluss (${p.art === "unterhalt" ? "§ 850d" : "§ 850f"} ZPO)`;
  return `${wer}: ${formatEuro(betrag)}${rest}. Netto nach § 850e ZPO ${formatEuro(netto)}${ohne}; ${grenze}.`;
}
