import { formatEuro, type BasisPoints, type Cents } from "../money.ts";
import { anteilig, beitrag, haelftig, uebergangArbeitnehmer, uebergangGesamt } from "./rechnen.ts";
import { type Anteile, type Beschaeftigt, einmalanteil, type Einmalzahlung, KEINE, mitSummen, type SvBeitraege } from "./typen.ts";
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

/**
 * Zuschuss zur privaten Kranken- und Pflegeversicherung: der Arbeitgeberanteil bei Versicherungspflicht, in der
 * Krankenversicherung mit dem durchschnittlichen Zusatzbeitrag, höchstens die Hälfte des tatsächlichen Beitrags
 * (§ 257 Abs. 2 Satz 2 SGB V, § 61 Abs. 2 SGB XI).
 */
function pkvZuschuss(e: Beschaeftigt, w: SvWerteVoll): { kv: Cents; pv: Cents } {
  if (e.kv.art !== "privat") return { kv: 0, pv: 0 };
  const tage = e.svTage ?? 30;
  const kv = beitrag(Math.min(e.entgelt, anteilig(w.bbgKv, tage)), w.kv + w.kvZusatzDurchschnitt, 2);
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

/** Laufendes Entgelt des Monats bis zu den monatlichen Grenzen, im Teilmonat anteilig nach Sozialversicherungstagen */
const laufendeBemessung = ({ entgelt, svTage = 30 }: Beschaeftigt, w: SvWerteVoll): Bemessung => ({
  kv: Math.min(entgelt, anteilig(w.bbgKv, svTage)),
  pv: Math.min(entgelt, anteilig(w.bbgPv, svTage)),
  rvAv: Math.min(entgelt, anteilig(w.bbgRvAv, svTage)),
});

/** Was die anteiligen Jahresgrenzen (§ 23a Abs. 3 SGB IV) nach dem Entgelt bis einschließlich dieses Monats noch übrig lassen */
function freieBemessung(einmal: Pick<Einmalzahlung, "svTage" | "bisher">, laufend: Bemessung, w: SvWerteVoll): Bemessung {
  const frei = (grenze: Cents, bisher: Cents) => Math.max(Math.floor((grenze * einmal.svTage) / 30) - bisher, 0);
  return {
    kv: frei(w.bbgKv, einmal.bisher.kv + laufend.kv),
    pv: frei(w.bbgPv, einmal.bisher.pv + laufend.pv),
    rvAv: frei(w.bbgRvAv, einmal.bisher.rvAv + laufend.rvAv),
  };
}

const plus = (a: Anteile, b: Anteile): Anteile => ({ an: a.an + b.an, ag: a.ag + b.ag });

/** Anteile je Zweig ohne Übergangsbereich; privat Versicherte zahlen nur RV und AV */
function zweige(b: Bemessung, e: Beschaeftigt, w: SvWerteVoll) {
  const gesetzlich = e.kv.art === "gesetzlich" ? e.kv : null;
  return {
    bemessung: { kvPv: b.kv, rvAv: b.rvAv, arbeitnehmer: null, ...(b.pv === b.kv ? {} : { pv: b.pv }) },
    kv: gesetzlich ? haelftig(b.kv, w.kv) : KEINE,
    kvZusatz: gesetzlich ? haelftig(b.kv, gesetzlich.zusatzbeitrag) : KEINE,
    pv: gesetzlich ? pflege(b.pv, e, w) : KEINE,
    rv: haelftig(b.rvAv, w.rv),
    av: haelftig(b.rvAv, w.av),
  };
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
  const frei = freieBemessung(einmal, laufendeBemessung(e, w), w);
  const pflichtversichert = e.kv.art === "gesetzlich" && !e.kv.freiwillig;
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
  return { pflichtig, zweige: zweige(pflichtig, e, w), jahr: null };
}

/**
 * Beiträge außerhalb des Übergangsbereichs, vom laufenden und vom einmaligen Entgelt getrennt gerechnet und gerundet; privat
 * Versicherte bekommen den Zuschuss
 */
function regulaer(e: Beschaeftigt, w: SvWerteVoll, vorjahr: SvVorjahr | null): SvBeitraege {
  const laufend = laufendeBemessung(e, w);
  const l = zweige(laufend, e, w);
  const { pflichtig, zweige: z, jahr } = einmaligeZweige(e, laufend, w, vorjahr);
  const kvPv = laufend.kv + pflichtig.kv;
  const pv = laufend.pv + pflichtig.pv;
  const summe = {
    bemessung: { kvPv, rvAv: laufend.rvAv + pflichtig.rvAv, arbeitnehmer: null, ...(pv === kvPv ? {} : { pv }) },
    kv: plus(l.kv, z.kv),
    kvZusatz: plus(l.kvZusatz, z.kvZusatz),
    pv: plus(l.pv, z.pv),
    rv: plus(l.rv, z.rv),
    av: plus(l.av, z.av),
  };
  const umlage = umlagen(laufend.rvAv, summe.bemessung.rvAv, e, w);
  const vorjahrsteil = jahr
    ? {
        vorjahr: jahr.jahr,
        anteile: { kv: z.kv, kvZusatz: z.kvZusatz, pv: z.pv, rv: z.rv, av: z.av, insolvenzgeld: beitrag(pflichtig.rvAv, jahr.werte.insolvenzgeld) },
      }
    : null;
  return mitSummen({
    personengruppe: "beschaeftigt",
    ...summe,
    umlagen: vorjahrsteil ? { ...umlage, insolvenzgeld: beitrag(laufend.rvAv, w.insolvenzgeld) + vorjahrsteil.anteile.insolvenzgeld } : umlage,
    pauschsteuer: 0,
    ...(e.einmalzahlung ? { einmalig: { ...einmalanteil(summe, l), ...vorjahrsteil } } : {}),
    ...(e.kv.art === "privat" ? { zuschuss: pkvZuschuss(e, w) } : {}),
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
  });
}

/** Entgelt eines Teilmonats auf den ganzen Monat hochgerechnet */
const aufMonat = (entgelt: Cents, svTage: number): Cents => (svTage === 30 || svTage === 0 ? entgelt : Math.round((entgelt * 30) / svTage));

/** Im Teilmonat gilt die Formel für das auf 30 Tage hochgerechnete Entgelt, das Ergebnis dann anteilig (Gemeinsames Rundschreiben, 4.3.5) */
function uebergangBeitraege(imMonat: Cents, e: Beschaeftigt, w: SvWerteVoll) {
  const tage = e.svTage ?? 30;
  const entgelt = aufMonat(imMonat, tage);
  const unterGrenze = entgelt <= w.geringfuegigkeitsgrenze;
  const gesamt = anteilig(unterGrenze ? beitrag(entgelt, w.faktorF) : uebergangGesamt(entgelt, w), tage);
  const arbeitnehmer = unterGrenze ? 0 : anteilig(uebergangArbeitnehmer(entgelt, w), tage);
  const zusatzbeitrag = e.kv.art === "gesetzlich" ? e.kv.zusatzbeitrag : 0;
  const pvBasis = uebergangZweig(gesamt, arbeitnehmer, w.pv, e.sachsen ? w.pvAnSachsen - w.pv / 2 : 0);
  const zuschlag = e.pflege.kinderlosenzuschlag ? beitrag(gesamt, w.pvZuschlagKinderlos) : 0;
  const abschlag = beitrag(arbeitnehmer, abschlaege(e.pflege.kinderUnter25, w) * w.pvAbschlagJeKind);
  return {
    bemessung: { kvPv: gesamt, rvAv: gesamt, arbeitnehmer },
    kv: uebergangZweig(gesamt, arbeitnehmer, w.kv),
    kvZusatz: uebergangZweig(gesamt, arbeitnehmer, zusatzbeitrag),
    pv: { an: pvBasis.an + zuschlag - abschlag, ag: pvBasis.ag },
    rv: uebergangZweig(gesamt, arbeitnehmer, w.rv),
    av: uebergangZweig(gesamt, arbeitnehmer, w.av),
  };
}

/**
 * Ob für die Beschäftigung der Übergangsbereich gilt. Es entscheidet das regelmäßige Entgelt mit den vertraglichen
 * Sonderzahlungen, nicht der einzelne Monat (§ 20 Abs. 2 SGB IV); ausdrücklich abwählen lässt er sich für Fälle, in denen
 * die Summe mehrerer Beschäftigungen über 2.000 € liegt.
 */
const giltUebergang = (e: Beschaeftigt, regelmaessig: Cents, w: SvWerteVoll) => e.uebergangsbereich !== false && imUebergangsbereich(regelmaessig, w);

/** Beschäftigungen, die sich nicht rechnen lassen; der Text nennt den Grund */
export function nichtRechenbar(e: Beschaeftigt, w: SvWerteVoll, vorjahrHinterlegt: boolean): string | null {
  const regelmaessig = e.regelmaessigesEntgelt ?? e.entgelt;
  if (regelmaessig > 0 && regelmaessig <= w.geringfuegigkeitsgrenze) {
    return `Ein regelmäßiges Entgelt bis ${formatEuro(w.geringfuegigkeitsgrenze)} im Monat ist geringfügig. Lege die Beschäftigung als Minijob an.`;
  }
  if (giltUebergang(e, regelmaessig, w) && e.kv.art === "privat") {
    return "Eine private Krankenversicherung im Übergangsbereich (Midijob) rechnet OpenBuch nicht. Der Zuschuss des Arbeitgebers ist dafür nicht sicher geklärt.";
  }
  return e.einmalzahlung ? einmalzahlungNichtRechenbar(e, e.einmalzahlung, w, vorjahrHinterlegt) : null;
}

function einmalzahlungNichtRechenbar(e: Beschaeftigt, einmal: Einmalzahlung, w: SvWerteVoll, vorjahrHinterlegt: boolean): string | null {
  const midijob = giltUebergang(e, e.regelmaessigesEntgelt ?? e.entgelt, w);
  if (maerzklausel(e, einmal, w) && (!einmal.vorjahr || !vorjahrHinterlegt || midijob)) {
    return `Die Einmalzahlung gehört nach der Märzklausel zum Dezember des Vorjahres (§ 23a Abs. 4 SGB IV), mit dessen Beiträgen und einer eigenen Meldung. ${midijob ? "Das rechnet OpenBuch im Übergangsbereich nicht." : "Dafür fehlt der vollständige Stand des Vorjahres: festgeschriebene Abrechnungen oder ein Vortrag mit Sozialversicherungstagen, beitragspflichtigem Entgelt und Zusatzbeitrag."} Zahl sie ab April aus oder lass den Monat extern abrechnen.`;
  }
  if (midijob && (e.svTage ?? 30) !== 30) {
    return "Eine Einmalzahlung in einem Teilmonat des Übergangsbereichs (Midijob) rechnet OpenBuch nicht. Zahl sie in einem ganzen Monat aus.";
  }
  if (e.kv.art === "privat" && freieBemessung(einmal, laufendeBemessung(e, w), w).kv > 0) {
    return "Eine Einmalzahlung bei privater Krankenversicherung rechnet OpenBuch nur, wenn das Gehalt schon über der Beitragsbemessungsgrenze der Krankenversicherung liegt. Sonst ändert sich auch der Zuschuss des Arbeitgebers.";
  }
  return null;
}

/**
 * Beiträge eines Monats; über 2.000 € im einzelnen Monat, auch durch eine Einmalzahlung, gelten im Midijob die regulären
 * Anteile (§ 20 Abs. 2a Satz 1 SGB IV), im Teilmonat nach dem hochgerechneten Entgelt
 */
export function beschaeftigt(e: Beschaeftigt, w: SvWerteVoll, vorjahr: SvVorjahr | null = null): SvBeitraege {
  const imMonat = aufMonat(e.entgelt, e.svTage ?? 30) + (e.einmalzahlung?.betrag ?? 0);
  const uebergangMonat = giltUebergang(e, e.regelmaessigesEntgelt ?? e.entgelt, w) && imMonat <= w.uebergangsbereichBis;
  return uebergangMonat ? uebergang(e, w) : regulaer(e, w, vorjahr);
}
