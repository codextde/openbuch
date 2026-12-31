import type { FiktivesEntgelt } from "../kurzarbeit/typen.ts";
import { formatEuro, type BasisPoints, type Cents } from "../money.ts";
import { anteilAnGrenze, anteilig, beitrag, haelftig, uebergangArbeitnehmer, uebergangGesamt, verhaeltnis } from "./rechnen.ts";
import { type Anteile, type Beschaeftigt, einmalanteil, type Einmalzahlung, KEINE, mitSummen, type SvBeitraege } from "./typen.ts";
import {
  alleinArbeitgeber,
  alleinAusEinmaligem,
  aufMonat,
  geringverdiener,
  nachStand,
  ohneFreie,
  plus,
  plusZweige,
  uebergangNachStand,
  versicherung,
  versicherungNichtRechenbar,
  type Zweige,
} from "./versicherung.ts";
import type { SvWerteVoll } from "./werte-beschaeftigt.ts";

/** Ob das Entgelt im Übergangsbereich liegt: über der Geringfügigkeitsgrenze bis einschließlich 2.000 € (§ 20 Abs. 2 SGB IV) */
export const imUebergangsbereich = (entgelt: Cents, w: Pick<SvWerteVoll, "geringfuegigkeitsgrenze" | "uebergangsbereichBis">): boolean =>
  entgelt > w.geringfuegigkeitsgrenze && entgelt <= w.uebergangsbereichBis;

/** Zahl der Abschläge: ab dem zweiten Kind unter 25, höchstens bis zum fünften (§ 55 Abs. 3 SGB XI) */
const abschlaege = (kinderUnter25: number, w: SvWerteVoll): number => Math.min(Math.max(kinderUnter25 - 1, 0), w.pvAbschlaegeHoechstens);

/**
 * Pflegeversicherung außerhalb des Übergangsbereichs. Ohne Sachsen, Zuschlag und Abschläge je zur Hälfte; sonst
 * tragen beide verschieden viel, und der Beitrag ist die Summe der getrennt gerundeten Anteile (§ 2 Abs. 1 Satz 3
 * BVV). Zuschlag und Abschläge gehen in einen Satz ein (Satz 4: „unter Berücksichtigung eines Beitragszuschlags oder von
 * Beitragsabschlägen“); so auch die Beitragstabelle der KKH ab 1.1.2026: 5.812,50 € kinderlos 139,50 €, nicht
 * 104,63 € + 34,88 €. Sätze in halben Basispunkten, damit auch ein ungerader Gesamtsatz genau halbiert wird.
 */
function pflege(basis: Cents, e: Beschaeftigt, w: SvWerteVoll): Anteile {
  const { kinderlosenzuschlag, kinderUnter25 } = e.pflege;
  const abschlag = abschlaege(kinderUnter25, w) * w.pvAbschlagJeKind;
  if (!e.sachsen && !kinderlosenzuschlag && abschlag === 0) return haelftig(basis, w.pv);
  const anHalb = (e.sachsen ? 2 * w.pvAnSachsen : w.pv) + 2 * ((kinderlosenzuschlag ? w.pvZuschlagKinderlos : 0) - abschlag);
  const agHalb = e.sachsen ? 2 * w.pvAgSachsen : w.pv;
  return { an: beitrag(basis, anHalb, 2), ag: beitrag(basis, agHalb, 2) };
}

const kvSatz = (e: Beschaeftigt, w: SvWerteVoll): BasisPoints => (versicherung(e).kv === "ermaessigt" ? w.kvErmaessigt : w.kv);

/**
 * Zuschuss zur privaten Kranken- und Pflegeversicherung: der Arbeitgeberanteil bei Versicherungspflicht, in der
 * Krankenversicherung mit dem durchschnittlichen Zusatzbeitrag, höchstens die Hälfte des tatsächlichen Beitrags
 * (§ 257 Abs. 2 Satz 2 und 3 SGB V, § 61 Abs. 2 SGB XI).
 */
function pkvZuschuss(e: Beschaeftigt, w: SvWerteVoll): { kv: Cents; pv: Cents } {
  if (e.kv.art !== "privat" || versicherung(e).kv === "frei") return { kv: 0, pv: 0 };
  const tage = e.svTage ?? 30;
  const kv = beitrag(Math.min(e.entgelt, anteilig(w.bbgKv, tage)), kvSatz(e, w) + w.kvZusatzDurchschnitt, 2);
  const pv = beitrag(Math.min(e.entgelt, anteilig(w.bbgPv, tage)), e.sachsen ? 2 * w.pvAgSachsen : w.pv, 2);
  return { kv: Math.min(kv, Math.floor(anteilig(e.kv.beitragKv, tage) / 2)), pv: Math.min(pv, Math.floor(anteilig(e.kv.beitragPv, tage) / 2)) };
}

/**
 * Umlagen U1, U2 und Insolvenzgeld vom Entgelt, nach dem die Rentenversicherungsbeiträge bemessen werden (§ 7 Abs. 1
 * AAG, § 358 Abs. 2 SGB III); im Übergangsbereich ist das die reduzierte beitragspflichtige Einnahme. Einmalzahlungen
 * zählen nur für das Insolvenzgeld (§ 7 Abs. 2 Satz 2 AAG).
 */
function umlagen(laufend: Cents, gesamt: Cents, e: Beschaeftigt, w: SvWerteVoll): SvBeitraege["umlagen"] {
  return {
    u1: e.umlagen.u1 === null ? 0 : beitrag(laufend, e.umlagen.u1),
    u2: beitrag(laufend, e.umlagen.u2),
    insolvenzgeld: beitrag(gesamt, w.insolvenzgeld),
  };
}

interface Bemessung {
  kv: Cents;
  pv: Cents;
  rvAv: Cents;
}

/**
 * Laufendes Entgelt des Monats bis zu den monatlichen Grenzen, im Teilmonat anteilig nach Sozialversicherungstagen; mit weiteren
 * Beschäftigungen höchstens der Anteil an der gemeinsamen Grenze
 */
const laufendeBemessung = ({ entgelt, svTage = 30, mehrfach }: Beschaeftigt, w: SvWerteVoll): Bemessung => {
  const andere = mehrfach?.imMonat ?? [];
  const bis = (grenze: Cents, mit: readonly Cents[]) => anteilAnGrenze(entgelt, mit, anteilig(grenze, svTage));
  const inKv = mehrfach?.kvAllein ? [] : andere;
  return { kv: bis(w.bbgKv, inKv), pv: bis(w.bbgPv, inKv), rvAv: bis(w.bbgRvAv, andere) };
};

/** Was die anteiligen Jahresgrenzen (§ 23a Abs. 3 SGB IV) nach dem Entgelt bis einschließlich dieses Monats noch übrig lassen */
function freieBemessung(einmal: Pick<Einmalzahlung, "svTage" | "svTageKv" | "bisher">, laufend: Bemessung, w: SvWerteVoll): Bemessung {
  const frei = (grenze: Cents, bisher: Cents, tage = einmal.svTage) => Math.max(Math.floor((grenze * tage) / 30) - bisher, 0);
  return {
    kv: frei(w.bbgKv, einmal.bisher.kv + laufend.kv, einmal.svTageKv),
    pv: frei(w.bbgPv, einmal.bisher.pv + laufend.pv, einmal.svTageKv),
    rvAv: frei(w.bbgRvAv, einmal.bisher.rvAv + laufend.rvAv),
  };
}

/** Zuschüsse, die der Betrieb mit dem Lohn auszahlt; `rv` ist sein Anteil, müsste die Person nicht in ein Versorgungswerk einzahlen (§ 172a SGB VI) */
function zuschuesse(e: Beschaeftigt, w: SvWerteVoll, rv: Anteile): Pick<SvBeitraege, "zuschuss"> {
  const befreit = versicherung(e).rv === "befreit";
  if (e.kv.art !== "privat" && !befreit) return {};
  return { zuschuss: { ...pkvZuschuss(e, w), ...(befreit ? { rv: rv.ag, rvBeitrag: rv.an + rv.ag } : {}) } };
}

const zusammen = (a: Bemessung, b: Bemessung): Bemessung => ({ kv: a.kv + b.kv, pv: a.pv + b.pv, rvAv: a.rvAv + b.rvAv });

/** Fiktives Entgelt bei Kurzarbeit, soweit das gezahlte die Grenzen noch nicht ausschöpft */
function fiktiveBemessung(e: Beschaeftigt, laufend: Bemessung, w: SvWerteVoll): Bemessung {
  const bis = (grenze: Cents, gezahlt: Cents) => Math.min(e.fiktiv ?? 0, Math.max(grenze - gezahlt, 0));
  return { kv: bis(w.bbgKv, laufend.kv), pv: bis(w.bbgPv, laufend.pv), rvAv: bis(w.bbgRvAv, laufend.rvAv) };
}

/**
 * Beiträge aus dem fiktiven Entgelt trägt der Arbeitgeber allein, auch den Zusatzbeitrag (§ 249 Abs. 2 SGB V, § 168 Abs. 1 Nr. 1a SGB VI,
 * § 58 Abs. 1 Satz 2 SGB XI); für freiwillig Versicherte ist es der Zuschuss in gleicher Höhe (§ 257 Abs. 1 SGB V). Der halbe Satz wird
 * gerundet und verdoppelt (§ 2 Abs. 1 BVV). Ohne Arbeitslosenversicherung, weil Kurzarbeitergeld kein Entgelt ist, und ohne Zuschlag für
 * Kinderlose, den die Bundesagentur pauschal zahlt (§ 60 Abs. 7 SGB XI).
 */
function fiktiveBeitraege(b: Bemessung, e: Beschaeftigt, w: SvWerteVoll): FiktivesEntgelt {
  const allein = (basis: Cents, satz: BasisPoints): Cents => 2 * beitrag(basis, satz, 2);
  return {
    kv: b.kv,
    pv: b.pv,
    rv: b.rvAv,
    beitraege: {
      kv: allein(b.kv, kvSatz(e, w)),
      kvZusatz: e.kv.art === "gesetzlich" ? allein(b.kv, e.kv.zusatzbeitrag) : 0,
      pv: allein(b.pv, w.pv),
      rv: allein(b.rvAv, w.rv),
    },
  };
}

/** Anteile je Zweig ohne Übergangsbereich; privat Versicherte zahlen nur RV und AV */
function zweige(b: Bemessung, e: Beschaeftigt, w: SvWerteVoll): Zweige {
  const v = versicherung(e);
  const gesetzlich = e.kv.art === "gesetzlich" && v.kv !== "frei" ? e.kv : null;
  return {
    kv: gesetzlich ? haelftig(b.kv, kvSatz(e, w)) : KEINE,
    kvZusatz: gesetzlich ? haelftig(b.kv, gesetzlich.zusatzbeitrag) : KEINE,
    pv: gesetzlich ? pflege(b.pv, e, w) : KEINE,
    rv: nachStand(haelftig(b.rvAv, w.rv), v.rv),
    av: e.mehrfach?.ohneAv ? KEINE : nachStand(haelftig(b.rvAv, w.av), v.av),
  };
}

/**
 * Anteile in der Ausbildung bis 325 €: Der Betrieb trägt alles, auch den Zuschlag für Kinderlose; Zusatzbeitrag ist der
 * durchschnittliche (§ 242 Abs. 3 Satz 1 Nr. 6 SGB V), Abschläge für Kinder entfallen (§ 59a Satz 2 SGB XI). `allein` ist der Teil
 * von `b`, den er so trägt.
 */
function zweigeGeringverdiener(b: Bemessung, allein: (pflichtig: Cents) => Cents, e: Beschaeftigt, w: SvWerteVoll): Zweige {
  const durchschnitt: Beschaeftigt = { ...e, kv: e.kv.art === "gesetzlich" ? { ...e.kv, zusatzbeitrag: w.kvZusatzDurchschnitt } : e.kv };
  const nurBetrieb = { kv: allein(b.kv), pv: allein(b.pv), rvAv: allein(b.rvAv) };
  const z = zweige(nurBetrieb, { ...durchschnitt, pflege: { ...e.pflege, kinderUnter25: 0 } }, w);
  const rest = { kv: b.kv - nurBetrieb.kv, pv: b.pv - nurBetrieb.pv, rvAv: b.rvAv - nurBetrieb.rvAv };
  const betrieb = Object.fromEntries(Object.entries(z).map(([k, a]) => [k, alleinArbeitgeber(a)])) as unknown as Zweige;
  return plusZweige(betrieb, zweige(rest, durchschnitt, w));
}

/** Werte des Vorjahres für die Märzklausel */
export interface SvVorjahr {
  jahr: number;
  werte: SvWerteVoll;
}

const OHNE_LAUFEND: Bemessung = { kv: 0, pv: 0, rvAv: 0 };

/**
 * Märzklausel (§ 23a Abs. 4 und 5 SGB IV): Von Januar bis März gehört eine Einmalzahlung ganz zum Vorjahr, wenn sie mit dem
 * übrigen Entgelt die anteilige Jahresgrenze übersteigt; bei Pflichtversicherten zählt die der Krankenversicherung, sonst
 * die der Rentenversicherung.
 */
function maerzklausel(e: Beschaeftigt, einmal: Einmalzahlung, w: SvWerteVoll): boolean {
  const laufend = laufendeBemessung(e, w);
  const frei = freieBemessung(einmal, zusammen(laufend, fiktiveBemessung(e, laufend, w)), w);
  const pflichtversichert = e.kv.art === "gesetzlich" && !e.kv.freiwillig && versicherung(e).kv !== "frei";
  return einmal.maerz && einmal.betrag > (pflichtversichert ? frei.kv : frei.rvAv);
}

/** Beitragspflichtiger Teil der Einmalzahlung und die Anteile daraus; nach der Märzklausel mit Grenzen, Sätzen und Merkmalen des Vorjahres */
function einmaligeZweige(e: Beschaeftigt, laufend: Bemessung, w: SvWerteVoll, vorjahr: SvVorjahr | null) {
  const einmal = e.einmalzahlung;
  if (!einmal) return { pflichtig: OHNE_LAUFEND, zweige: zweige(OHNE_LAUFEND, e, w), jahr: null };
  const bis = (frei: Bemessung): Bemessung => ({
    kv: Math.min(einmal.betrag, frei.kv),
    pv: Math.min(einmal.betrag, frei.pv),
    rvAv: Math.min(einmal.betrag, frei.rvAv),
  });
  if (vorjahr && einmal.vorjahr && maerzklausel(e, einmal, w)) {
    const { svTage, beitragspflichtig, zusatzbeitrag, pflege: merkmale } = einmal.vorjahr;
    const pflichtig = bis(freieBemessung({ svTage, bisher: beitragspflichtig }, OHNE_LAUFEND, vorjahr.werte));
    const damals = { ...e, pflege: merkmale, kv: e.kv.art === "gesetzlich" ? { ...e.kv, zusatzbeitrag } : e.kv };
    return { pflichtig, zweige: zweige(pflichtig, damals, vorjahr.werte), jahr: vorjahr };
  }
  const pflichtig = bis(freieBemessung(einmal, laufend, w));
  const anteile = geringverdiener(e) ? zweigeGeringverdiener(pflichtig, (n) => alleinAusEinmaligem(e, n), e, w) : zweige(pflichtig, e, w);
  return { pflichtig, zweige: anteile, jahr: null };
}

/** Laufende Anteile mit den Beiträgen aus dem fiktiven Entgelt */
const mitFiktivem = (l: Zweige, f: FiktivesEntgelt["beitraege"]): Zweige => ({
  av: l.av,
  kv: plus(l.kv, { an: 0, ag: f.kv }),
  kvZusatz: plus(l.kvZusatz, { an: 0, ag: f.kvZusatz }),
  pv: plus(l.pv, { an: 0, ag: f.pv }),
  rv: plus(l.rv, { an: 0, ag: f.rv }),
});

/**
 * Beiträge außerhalb des Übergangsbereichs, vom laufenden und vom einmaligen Entgelt getrennt gerechnet und gerundet; privat
 * Versicherte bekommen den Zuschuss
 */
function regulaer(e: Beschaeftigt, w: SvWerteVoll, vorjahr: SvVorjahr | null): SvBeitraege {
  const gezahlt = laufendeBemessung(e, w);
  const fiktiv = fiktiveBeitraege(fiktiveBemessung(e, gezahlt, w), e, w);
  // Auch das fiktive Entgelt füllt die Jahresgrenzen für eine Einmalzahlung, selbst in der Arbeitslosenversicherung
  const laufend: Bemessung = { kv: gezahlt.kv + fiktiv.kv, pv: gezahlt.pv + fiktiv.pv, rvAv: gezahlt.rvAv + fiktiv.rv };
  const l = mitFiktivem(geringverdiener(e) ? zweigeGeringverdiener(gezahlt, (n) => n, e, w) : zweige(gezahlt, e, w), fiktiv.beitraege);
  const { pflichtig, zweige: z, jahr } = einmaligeZweige(e, laufend, w, vorjahr);
  const kvPv = laufend.kv + pflichtig.kv;
  const pv = laufend.pv + pflichtig.pv;
  const summe = {
    bemessung: { kvPv, rvAv: laufend.rvAv + pflichtig.rvAv, arbeitnehmer: null, ...(pv === kvPv ? {} : { pv }) },
    ...plusZweige(l, z),
  };
  // Umlagen bei Kurzarbeit nur vom gezahlten Entgelt (§ 7 Abs. 2 Satz 3 AAG, § 358 Abs. 2 SGB III)
  const umlage = umlagen(gezahlt.rvAv, gezahlt.rvAv + pflichtig.rvAv, e, w);
  const vorjahrsteil = jahr
    ? {
        vorjahr: jahr.jahr,
        anteile: { kv: z.kv, kvZusatz: z.kvZusatz, pv: z.pv, rv: z.rv, av: z.av, insolvenzgeld: beitrag(pflichtig.rvAv, jahr.werte.insolvenzgeld) },
      }
    : null;
  return mitSummen({
    personengruppe: "beschaeftigt",
    ...summe,
    umlagen: vorjahrsteil ? { ...umlage, insolvenzgeld: beitrag(gezahlt.rvAv, w.insolvenzgeld) + vorjahrsteil.anteile.insolvenzgeld } : umlage,
    pauschsteuer: 0,
    ...(e.einmalzahlung
      ? { einmalig: { ...einmalanteil(summe, { ...l, bemessung: { kvPv: laufend.kv, rvAv: laufend.rvAv, arbeitnehmer: null } }), ...vorjahrsteil } }
      : {}),
    ...zuschuesse(e, w, plus(haelftig(laufend.rvAv, w.rv), haelftig(pflichtig.rvAv, w.rv))),
    ...(e.fiktiv ? { fiktiv } : {}),
  });
}

/**
 * Zweig im Übergangsbereich nach § 2 Abs. 2 Satz 1, 3 und 4 BVV: Der Beitrag ist der halbe Satz auf die Einnahme
 * nach § 20 Abs. 2a Satz 1 SGB IV, gerundet und verdoppelt; der Anteil des Beschäftigten der halbe Satz auf die
 * Einnahme nach Satz 6, gerundet; der Arbeitgeber trägt die Differenz (ebenso § 249 Abs. 3 SGB V, § 168 Abs. 1
 * Nr. 1d SGB VI, § 58 Abs. 5 SGB XI). `anZusatz`: was der Beschäftigte in Sachsen auf die Einnahme nach Satz 6 mehr
 * trägt, zusammen mit dem halben Satz gerundet (Gemeinsames Rundschreiben Übergangsbereich vom 20.12.2022, 4.3.3, Beispiel 9).
 */
function uebergangZweig(gesamt: Cents, arbeitnehmer: Cents, satz: BasisPoints, anZusatz: BasisPoints = 0): Anteile {
  const an = beitrag(arbeitnehmer, satz + 2 * anZusatz, 2);
  return { an, ag: 2 * beitrag(gesamt, satz, 2) - an };
}

/**
 * Beiträge im Übergangsbereich. Den Kinderlosenzuschlag trägt der Beschäftigte allein, berechnet aus der Einnahme
 * nach § 20 Abs. 2a Satz 1 SGB IV (§ 2 Abs. 2 Satz 6 BVV); die Kinderabschläge mindern seinen Anteil und werden aus der
 * Einnahme nach Satz 6 berechnet (§ 2 Abs. 2 Satz 7 BVV); beide gesondert gerundet. Liegt der einzelne Monat nicht über
 * der Geringfügigkeitsgrenze, ist die Einnahme Faktor F × Entgelt, und der Arbeitgeber trägt den Beitrag allein bis auf
 * den Kinderlosenzuschlag (§ 2 Abs. 2 Satz 2, 5 und 6 BVV). Eine Einmalzahlung zählt zum Entgelt des Monats, für die
 * Umlagen U1 und U2 gilt die Einnahme ohne sie (Gemeinsames Rundschreiben, 4.3.8 und 4.3.9, Beispiel 26).
 */
export function uebergang(e: Beschaeftigt, w: SvWerteVoll): SvBeitraege {
  const ohne = uebergangBeitraege(e.entgelt, e, w);
  const mit = e.einmalzahlung ? uebergangBeitraege(e.entgelt + e.einmalzahlung.betrag, e, w) : ohne;
  return mitSummen({
    personengruppe: "beschaeftigt",
    ...mit,
    umlagen: umlagen(ohne.bemessung.rvAv, mit.bemessung.rvAv, e, w),
    pauschsteuer: 0,
    ...(e.einmalzahlung ? { einmalig: einmalanteil(mit, ohne) } : {}),
    ...zuschuesse(e, w, uebergangZweig(mit.bemessung.rvAv, mit.bemessung.arbeitnehmer, w.rv)),
  });
}

/** Tage des Monats mit mindestens einer der Beschäftigungen */
const tageMitEntgelt = (e: Beschaeftigt): number => (e.mehrfach?.ganzerMonat ? 30 : (e.svTage ?? 30));

const summeAndere = (e: Beschaeftigt, wann: "regelmaessig" | "imMonat"): Cents => e.mehrfach?.[wann].reduce((s, n) => s + n, 0) ?? 0;

/**
 * Im Teilmonat gilt die Formel für das auf 30 Tage hochgerechnete Entgelt, das Ergebnis dann anteilig (Gemeinsames Rundschreiben,
 * 4.3.5). Mit weiteren Beschäftigungen gilt sie für die Summe, davon entfällt auf diese ihr Anteil (4.3.4; gerundet wie dort Schritt für
 * Schritt).
 */
function uebergangBeitraege(imMonat: Cents, e: Beschaeftigt, w: SvWerteVoll) {
  const tage = tageMitEntgelt(e);
  const insgesamt = imMonat + summeAndere(e, "imMonat");
  const entgelt = aufMonat(insgesamt, tage);
  const unterGrenze = entgelt <= w.geringfuegigkeitsgrenze;
  const einnahme = (ganzerMonat: Cents) => verhaeltnis(anteilig(ganzerMonat, tage), imMonat, insgesamt);
  const gesamt = einnahme(unterGrenze ? beitrag(entgelt, w.faktorF) : uebergangGesamt(entgelt, w));
  const arbeitnehmer = unterGrenze ? 0 : einnahme(uebergangArbeitnehmer(entgelt, w));
  const v = versicherung(e);
  const zusatzbeitrag = e.kv.art === "gesetzlich" ? e.kv.zusatzbeitrag : 0;
  const pvBasis = uebergangZweig(gesamt, arbeitnehmer, w.pv, e.sachsen ? w.pvAnSachsen - w.pv / 2 : 0);
  const zuschlag = e.pflege.kinderlosenzuschlag ? beitrag(gesamt, w.pvZuschlagKinderlos) : 0;
  const abschlag = beitrag(arbeitnehmer, abschlaege(e.pflege.kinderUnter25, w) * w.pvAbschlagJeKind);
  return {
    bemessung: { kvPv: gesamt, rvAv: gesamt, arbeitnehmer },
    ...(v.kv === "frei"
      ? { kv: KEINE, kvZusatz: KEINE, pv: KEINE }
      : {
          kv: uebergangZweig(gesamt, arbeitnehmer, kvSatz(e, w)),
          kvZusatz: uebergangZweig(gesamt, arbeitnehmer, zusatzbeitrag),
          pv: { an: pvBasis.an + zuschlag - abschlag, ag: pvBasis.ag },
        }),
    rv: uebergangNachStand(uebergangZweig(gesamt, arbeitnehmer, w.rv), v.rv, gesamt, w.rv),
    av: e.mehrfach?.ohneAv ? KEINE : uebergangNachStand(uebergangZweig(gesamt, arbeitnehmer, w.av), v.av, gesamt, w.av),
  };
}

/** Regelmäßiges Entgelt mit dem der weiteren Beschäftigungen */
const regelmaessigInsgesamt = (e: Beschaeftigt): Cents => (e.regelmaessigesEntgelt ?? e.entgelt) + summeAndere(e, "regelmaessig");

/**
 * Ob für die Beschäftigung der Übergangsbereich gilt. Es entscheidet das regelmäßige Entgelt mit den vertraglichen
 * Sonderzahlungen, nicht der einzelne Monat (§ 20 Abs. 2 SGB IV); ausdrücklich abwählen lässt er sich für Fälle, in denen
 * die Summe mehrerer Beschäftigungen über 2.000 € liegt.
 */
const giltUebergang = (e: Beschaeftigt, regelmaessig: Cents, w: SvWerteVoll) =>
  e.uebergangsbereich !== false && !versicherung(e).ausbildung && imUebergangsbereich(regelmaessig, w);

/** Beschäftigungen, die sich nicht rechnen lassen; der Text nennt den Grund */
export function nichtRechenbar(e: Beschaeftigt, w: SvWerteVoll, vorjahrHinterlegt: boolean): string | null {
  const regelmaessig = regelmaessigInsgesamt(e);
  const v = versicherung(e);
  if (!v.ausbildung && regelmaessig > 0 && regelmaessig <= w.geringfuegigkeitsgrenze && !e.mehrfach?.ohneAv) {
    return `Ein regelmäßiges Entgelt bis ${formatEuro(w.geringfuegigkeitsgrenze)} im Monat ist geringfügig. Lege die Beschäftigung als Minijob an.`;
  }
  if (giltUebergang(e, regelmaessig, w) && e.kv.art === "privat" && v.kv !== "frei") {
    return "Eine private Krankenversicherung im Übergangsbereich (Midijob) rechnet OpenBuch nicht. Der Zuschuss des Arbeitgebers ist dafür nicht sicher geklärt.";
  }
  return (
    versicherungNichtRechenbar(e) ??
    mehrfachNichtRechenbar(e, regelmaessig, w) ??
    (e.einmalzahlung ? einmalzahlungNichtRechenbar(e, e.einmalzahlung, w, vorjahrHinterlegt) : null)
  );
}

/** Mehrere Beschäftigungen, deren Beiträge nur die Krankenkasse aus allen Meldungen richtig aufteilen kann */
function mehrfachNichtRechenbar(e: Beschaeftigt, regelmaessig: Cents, w: SvWerteVoll): string | null {
  const m = e.mehrfach;
  if (!m || m.regelmaessig.length === 0) return null;
  const uebergang = giltUebergang(e, regelmaessig, w);
  const grenze = m.kvAllein ? w.bbgRvAv : Math.min(w.bbgKv, w.bbgRvAv);
  const ueberGrenze = e.entgelt + summeAndere(e, "imMonat") + (e.einmalzahlung?.betrag ?? 0) > grenze;
  const pruefungen: [boolean, string][] = [
    [
      m.avAnders && (uebergang || giltUebergang(e, e.regelmaessigesEntgelt ?? e.entgelt, w)),
      "ein weiterer Minijob nur in der Arbeitslosenversicherung nicht mitzählt (Gemeinsames Rundschreiben Übergangsbereich, Beispiel 4)",
    ],
    [e.kv.art === "privat" && !m.kvAllein, "sich die Arbeitgeber den Zuschuss zur privaten Krankenversicherung teilen (§ 257 SGB V)"],
    [(e.svTage ?? 30) !== 30 && !m.ganzerMonat, "keine der Beschäftigungen den ganzen Monat dauert"],
    [
      ueberGrenze && ((e.svTage ?? 30) !== 30 || e.einmalzahlung !== undefined),
      "die Entgelte zusammen über einer Beitragsbemessungsgrenze liegen und der Monat nicht ganz oder eine Einmalzahlung dabei ist",
    ],
  ];
  const grund = pruefungen.find(([gilt]) => gilt)?.[1];
  return grund
    ? `Mehrere Beschäftigungen rechnet OpenBuch hier nicht, weil ${grund}. Frag die Krankenkasse nach den Anteilen und lass den Monat extern abrechnen.`
    : null;
}

function einmalzahlungNichtRechenbar(e: Beschaeftigt, einmal: Einmalzahlung, w: SvWerteVoll, vorjahrHinterlegt: boolean): string | null {
  const midijob = giltUebergang(e, regelmaessigInsgesamt(e), w);
  if (maerzklausel(e, einmal, w) && (!einmal.vorjahr || !vorjahrHinterlegt || midijob || geringverdiener(e))) {
    return `Die Einmalzahlung gehört nach der Märzklausel zum Dezember des Vorjahres (§ 23a Abs. 4 SGB IV), mit dessen Beiträgen und einer eigenen Meldung. ${midijob || geringverdiener(e) ? "Das rechnet OpenBuch im Übergangsbereich und bei kleinen Ausbildungsvergütungen nicht." : "Dafür fehlt der vollständige Stand des Vorjahres: festgeschriebene Abrechnungen oder ein Vortrag mit Sozialversicherungstagen, beitragspflichtigem Entgelt und Zusatzbeitrag."} ${einmal.svTage === 0 ? "Lass" : "Zahl sie ab April aus oder lass"} den Monat extern abrechnen.`;
  }
  if (midijob && (e.svTage ?? 30) !== 30) {
    return "Eine Einmalzahlung in einem Teilmonat des Übergangsbereichs (Midijob) rechnet OpenBuch nicht. Zahl sie in einem ganzen Monat aus.";
  }
  if (e.kv.art === "privat" && versicherung(e).kv !== "frei" && freieBemessung(einmal, laufendeBemessung(e, w), w).kv > 0) {
    return "Eine Einmalzahlung bei privater Krankenversicherung rechnet OpenBuch nur, wenn das Gehalt schon über der Beitragsbemessungsgrenze der Krankenversicherung liegt. Sonst ändert sich auch der Zuschuss des Arbeitgebers.";
  }
  return null;
}

/**
 * Beiträge eines Monats; über 2.000 € im einzelnen Monat, auch durch eine Einmalzahlung, gelten im Midijob die regulären
 * Anteile (§ 20 Abs. 2a Satz 1 SGB IV), im Teilmonat nach dem hochgerechneten Entgelt
 */
export function beschaeftigt(e: Beschaeftigt, w: SvWerteVoll, vorjahr: SvVorjahr | null = null): SvBeitraege {
  const imMonat = aufMonat(e.entgelt + summeAndere(e, "imMonat"), tageMitEntgelt(e)) + (e.einmalzahlung?.betrag ?? 0);
  const uebergangMonat = giltUebergang(e, regelmaessigInsgesamt(e), w) && imMonat <= w.uebergangsbereichBis;
  return ohneFreie(uebergangMonat ? uebergang(e, w) : regulaer(e, w, vorjahr), versicherung(e));
}
