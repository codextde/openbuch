import type { Bestandteil } from "../lohnabrechnung/typen.ts";
import { istStundenlohn, istZuschlag, type Lohnart, type Lohnposten, mitFreigrenzen } from "../lohnarten.ts";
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
 * - Unterhalt pfändet über die Tabelle hinaus bis zum Freibetrag des Gerichts, mindestens aber bis zur Tabelle (§ 850d Abs. 1 Satz 2 und
 *   3 ZPO), und zuerst aus dem Mehr, das nur er erreicht (§ 850e Nr. 4 ZPO).
 * - Es gilt die Reihenfolge der Zustellung (§ 804 Abs. 3 ZPO), bei einer Abtretung der Tag des Vertrags. Gleichzeitige teilen nach der
 *   Höhe ihrer Forderungen.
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
  /** Uhrzeit HH:MM, wo mehrere am selben Tag kamen; leer, wenn unbekannt */
  zugestelltUm?: string;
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
  if (p.unpfaendbar) return p.betrag;
  const teil = unterhalt ? 0.5 : 1;
  if (p.lohnart === "ueberstunden" || p.lohnart === "ueberstundenzuschlag") return Math.round((p.betrag * teil) / 2);
  if (p.lohnart === "urlaubsgeld" || p.lohnart === "jubilaeum") return Math.round(p.betrag * teil);
  if (p.lohnart === "weihnachtsgeld") return Math.round(Math.min(p.betrag, weihnachtsgeld) * teil);
  return istZuschlag(p.lohnart) && p.steuer === "frei" ? p.betrag : 0;
}

/** Von Hand als unpfändbar kennzeichnen lässt sich, was neben dem Grundlohn ins Netto geht; Zahlungen und Abzüge danach zählen ohnehin nicht */
export const unpfaendbarMoeglich = (key: string, art: Pick<Lohnart, "basis" | "abzug">): boolean =>
  !art.abzug && art.basis !== "zahlung" && !istStundenlohn(key);

/** Höchstens so viel Weihnachtsgeld ist unpfändbar: die Hälfte des auf 10 € aufgerundeten Freibetrags (§ 850a Nr. 4 ZPO) */
const weihnachtsgeldFrei = (jahr: number, monat: number): Cents => Math.ceil((pfaendungsgrundbetrag(jahr, monat) ?? 0) / 10_00) * 5_00;

/** Was nach einer Umwandlung in die Betriebsrente vom Lohn übrig ist; mehr kann nicht unpfändbar sein (BAG vom 14.10.2021, 8 AZR 96/20) */
export interface NachUmwandlung {
  laufend: Cents;
  einmalig: Cents;
}

/** Bezüge ohne die unpfändbaren und deren Summe */
export function ohneUnpfaendbares(
  posten: readonly Lohnposten[],
  jahr: number,
  monat: number,
  unterhalt: boolean,
  hoechstens: NachUmwandlung,
): { posten: Lohnposten[]; summe: Cents } {
  const weihnachtsgeld = weihnachtsgeldFrei(jahr, monat);
  const uebrig = { ...hoechstens };
  const teile = mitFreigrenzen(posten).posten.map((p) => {
    const topf = p.steuer === "einmalig" ? "einmalig" : "laufend";
    const frei = Math.min(unpfaendbar(p, weihnachtsgeld, unterhalt), p.wirkung === "geld" ? Math.max(uebrig[topf], 0) : p.betrag);
    if (p.wirkung === "geld") uebrig[topf] -= frei;
    return { p, frei };
  });
  return {
    posten: teile.filter(({ p, frei }) => p.betrag !== frei || frei === 0).map(({ p, frei }) => ({ ...p, betrag: p.betrag - frei })),
    summe: teile.reduce((s, t) => s + t.frei, 0),
  };
}

export interface PfaendbarerLohn {
  /** Netto nach § 850e ZPO mit Sachbezügen, für die Tabelle und für Unterhalt; null, wenn alle Beträge fest sind */
  netto: Cents | null;
  nettoUnterhalt: Cents;
  /** Sachbezüge darin; aus ihnen lässt sich nichts überweisen */
  sachbezug: Cents;
  /** Was in Geld auszuzahlen wäre, ohne Abschläge, Vorschüsse und Auslagen */
  bar: Cents;
  /** Unpfändbare Bezüge, die nicht mitzählen */
  unpfaendbar: Cents;
}

/** Nur gegenüber Unterhalt sind Überstunden, Urlaubs- und Weihnachtsgeld zur Hälfte mitzurechnen (§ 850d Abs. 1 Satz 2 ZPO) */
const nettoFuer = (p: LohnPfaendung, lohn: PfaendbarerLohn): Cents => (mitBeschluss(p) ? lohn.nettoUnterhalt : (lohn.netto ?? 0));
const mitBeschluss = (p: LohnPfaendung) => p.art === "unterhalt" && p.freibetrag !== null;

export function pfaendungFehler(p: Pick<LohnPfaendung, "art" | "glaeubiger" | "freibetrag" | "betrag">): string | null {
  if (p.art === "unterhalt" && p.freibetrag === null && p.betrag === null)
    return `${p.glaeubiger}: Bei Unterhalt gilt nicht die Tabelle. Trag den Betrag ein, der der Person nach dem Beschluss bleibt (§ 850d ZPO)`;
  return null;
}

/** Pfändungen in der Reihenfolge ihres Rangs; an einem Tag entscheidet die Uhrzeit, wenn sie bei allen bekannt ist */
function raenge(pfaendungen: readonly LohnPfaendung[]): LohnPfaendung[][] {
  const ohneUhrzeit = new Set(pfaendungen.filter((p) => !p.zugestelltUm).map((p) => p.zugestelltAm));
  const rang = (p: LohnPfaendung) => (ohneUhrzeit.has(p.zugestelltAm) ? p.zugestelltAm : `${p.zugestelltAm} ${p.zugestelltUm}`);
  return [...new Set(pfaendungen.map(rang))].sort().map((r) => pfaendungen.filter((p) => rang(p) === r));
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

/** Schon verteilt: nach der Tabelle oder von Hand, und je Freibetrag eines Gerichts, wie weit er in den Lohn reicht */
interface Verteilt {
  andere: Cents;
  mitFreibetrag: { reicht: Cents; betrag: Cents }[];
}

/**
 * Was eine Pfändung, die bis `reicht` in den Lohn geht, noch bekommt. Mit einem Freibetrag des Gerichts bleibt der Person dieser Betrag
 * nach allen Pfändungen (§ 850d Abs. 1 Satz 2 ZPO). Nach der Tabelle stört Unterhalt nur, soweit er mehr nimmt, als nur er erreicht.
 */
function moeglich(p: LohnPfaendung, reicht: Cents, { andere, mitFreibetrag }: Verteilt): Cents {
  const bis = (grenze: Cents) => mitFreibetrag.reduce((s, x) => (x.reicht <= grenze ? s + x.betrag : s), 0);
  if (p.freibetrag !== null) return reicht - andere - bis(Number.POSITIVE_INFINITY);
  const grenzen = [reicht, ...mitFreibetrag.map((x) => x.reicht).filter((r) => r > reicht)];
  return Math.min(...grenzen.map((g) => g - andere - bis(g)));
}

/** Gleicher Rang: Was nur einer erreicht, bekommt er allein; den Rest teilen sie nach der Höhe ihrer offenen Forderungen */
function teile(gleiche: readonly { moeglich: Cents; offen: Cents }[]): Cents[] {
  const betraege = gleiche.map(() => 0);
  const reihe = gleiche.map((x, i) => ({ ...x, i })).sort((a, b) => b.moeglich - a.moeglich);
  for (const [k, { moeglich: hoch }] of reihe.entries()) {
    const teilnehmer = reihe.slice(0, k + 1).map(({ i, offen }) => ({ i, forderung: offen - betraege[i]! }));
    // let: Jeder Anteil geht von der Schicht und seine Forderung von der Summe ab, so gehen die Cent auf
    let [rest, summe] = [hoch - (reihe[k + 1]?.moeglich ?? 0), teilnehmer.reduce((s, t) => s + t.forderung, 0)];
    for (const { i, forderung } of teilnehmer) {
      const anteil = summe > 0 ? Math.min(forderung, Math.round(rest * (forderung / summe))) : 0;
      betraege[i]! += anteil;
      rest -= anteil;
      summe -= forderung;
    }
  }
  return betraege;
}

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
  if (lohn.netto !== null && pfaendungsgrundbetrag(jahr, monat) === null)
    return { ok: false, meldung: "Für diesen Monat sind die Pfändungsfreigrenzen nicht hinterlegt (§ 850c ZPO)." };
  const netto = lohn.netto ?? 0;
  const nachTabelle = (p: LohnPfaendung) => (lohn.netto === null ? 0 : Math.max(netto - pfaendungsfrei(netto, p.unterhaltspflichten, jahr, monat)!, 0));
  const reichtBis = (p: LohnPfaendung) => {
    if (p.freibetrag === null) return nachTabelle(p);
    const nachBeschluss = Math.max(nettoFuer(p, lohn) - p.freibetrag, 0);
    return mitBeschluss(p) ? Math.max(nachBeschluss, nachTabelle(p)) : nachBeschluss;
  };
  const verteilt: Verteilt = { andere: 0, mitFreibetrag: [] };
  const summe = () => verteilt.mitFreibetrag.reduce((s, x) => s + x.betrag, verteilt.andere);
  const posten: Bestandteil[] = [];
  const hinweise: string[] = [];
  const nimm = (p: LohnPfaendung, betrag: Cents, gleiche: number) => {
    if (betrag > 0) posten.push(abzug(p, betrag));
    hinweise.push(erklaerung(p, lohn, { tabelle: nachTabelle(p), betrag, gleiche }));
  };
  for (const gleiche of raenge(pfaendungen)) {
    for (const p of gleiche.filter((x) => x.betrag !== null)) {
      const betrag = Math.max(Math.min(p.betrag!, p.offen ?? p.betrag!, lohn.bar - summe()), 0);
      verteilt.andere += betrag;
      nimm(p, betrag, 1);
    }
    const gerechnet = gleiche
      .filter((p) => p.betrag === null)
      .map((p) => {
        const geld = Math.min(lohn.bar, nettoFuer(p, lohn) - lohn.sachbezug) - summe();
        return {
          p,
          reicht: reichtBis(p),
          offen: p.offen ?? Number.MAX_SAFE_INTEGER,
          moeglich: Math.max(Math.min(moeglich(p, reichtBis(p), verteilt), geld), 0),
        };
      });
    const teilende = gerechnet.filter((x) => x.moeglich > 0 && x.offen > 0);
    const ohneForderung = teilende.length > 1 && teilende.find((x) => x.p.offen === null);
    if (ohneForderung) return { ok: false, meldung: gleicherTag(ohneForderung.p) };
    const betraege = teile(gerechnet);
    for (const [i, { p, reicht }] of gerechnet.entries()) {
      const betrag = betraege[i]!;
      if (p.freibetrag === null) verteilt.andere += betrag;
      else verteilt.mitFreibetrag.push({ reicht, betrag });
      nimm(p, betrag, teilende.length);
    }
  }
  return { ok: true, posten, hinweise: [...hinweise, ...mehrereUnterhalt(pfaendungen)] };
}

const gleicherTag = (p: LohnPfaendung) =>
  `${p.glaeubiger}: Am selben Tag kam noch eine Pfändung. Trag bei beiden die Uhrzeit der Zustellung ein oder, wenn sie gleichzeitig kamen, die Höhe der Forderung; dann teilt OpenBuch danach (§ 804 Abs. 3 ZPO).`;

const mehrereUnterhalt = (pfaendungen: readonly LohnPfaendung[]): string[] =>
  pfaendungen.filter((p) => mitBeschluss(p) && p.betrag === null && p.offen !== 0).length > 1
    ? [
        "Bei mehreren Pfändungen wegen Unterhalt geht unter ihnen der Rang nach § 1609 BGB vor, nicht der Tag der Zustellung (§ 850d Abs. 2 ZPO). OpenBuch teilt nach der Zustellung; stehen die Personen in einem anderen Rang, trag feste Beträge ein.",
      ]
    : [];

function erklaerung(p: LohnPfaendung, lohn: PfaendbarerLohn, { tabelle, betrag, gleiche }: { tabelle: Cents; betrag: Cents; gleiche: number }): string {
  const wer = `${PFAENDUNG_ARTEN[p.art]} ${p.glaeubiger}`.trim();
  const rest = p.offen === null ? "" : `, offen bleiben ${formatEuro(p.offen - betrag)}`;
  if (p.betrag !== null) {
    const vergleich = lohn.netto === null ? "" : ` Nach der Tabelle zu § 850c ZPO wären ${formatEuro(tabelle)} pfändbar.`;
    return `${wer}: ${formatEuro(betrag)} von Hand festgelegt${rest}.${vergleich}`;
  }
  const netto = nettoFuer(p, lohn);
  const ohne = lohn.unpfaendbar > 0 ? ` ohne unpfändbare Bezüge von ${formatEuro(lohn.unpfaendbar)} (§§ 850a, 851 ZPO)` : "";
  const pflichten =
    p.unterhaltspflichten === 1
      ? "einer Unterhaltspflicht"
      : p.unterhaltspflichten === 0
        ? "keiner Unterhaltspflicht"
        : `${p.unterhaltspflichten} Unterhaltspflichten`;
  const nachTabelle = `mit ${pflichten} sind davon ${formatEuro(tabelle)} pfändbar (§ 850c ZPO)`;
  const grenze =
    p.freibetrag === null
      ? nachTabelle
      : mitBeschluss(p) && netto - p.freibetrag < tabelle
        ? `der Beschluss lässt ${formatEuro(p.freibetrag)}, der Person bleibt aber nicht mehr als nach der Tabelle: ${nachTabelle} (§ 850d Abs. 1 Satz 3 ZPO)`
        : `der Person bleiben ${formatEuro(p.freibetrag)} nach dem Beschluss (${p.art === "unterhalt" ? "§ 850d" : "§ 850f"} ZPO)`;
  const geteilt = gleiche > 1 ? " Gleichzeitig zugestellte Pfändungen teilen nach der Höhe ihrer Forderungen." : "";
  return `${wer}: ${formatEuro(betrag)}${rest}. Netto nach § 850e ZPO ${formatEuro(netto)}${ohne}; ${grenze}.${geteilt}`;
}
