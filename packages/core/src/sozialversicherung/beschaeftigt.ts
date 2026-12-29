import { formatEuro, type BasisPoints, type Cents } from "../money.ts";
import { beitrag, haelftig, uebergangArbeitnehmer, uebergangGesamt } from "./rechnen.ts";
import { type Anteile, type Beschaeftigt, KEINE, mitSummen, type SvBeitraege } from "./typen.ts";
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
  const kv = beitrag(Math.min(e.entgelt, w.bbgKv), w.kv + w.kvZusatzDurchschnitt, 2);
  const pv = beitrag(Math.min(e.entgelt, w.bbgPv), e.sachsen ? 2 * w.pvAgSachsen : w.pv, 2);
  return { kv: Math.min(kv, Math.floor(e.kv.beitragKv / 2)), pv: Math.min(pv, Math.floor(e.kv.beitragPv / 2)) };
}

/**
 * Umlagen U1, U2 und Insolvenzgeld vom Entgelt, nach dem die Rentenversicherungsbeiträge bemessen werden (§ 7 Abs. 1
 * AAG, § 358 Abs. 2 SGB III); im Übergangsbereich ist das die reduzierte beitragspflichtige Einnahme.
 */
function umlagen(basis: Cents, e: Beschaeftigt, w: SvWerteVoll): SvBeitraege["umlagen"] {
  return {
    u1: e.umlagen.u1 === null ? 0 : beitrag(basis, e.umlagen.u1),
    u2: beitrag(basis, e.umlagen.u2),
    insolvenzgeld: beitrag(basis, w.insolvenzgeld),
  };
}

/** Beiträge außerhalb des Übergangsbereichs; privat Versicherte zahlen nur RV und AV und bekommen den Zuschuss */
function regulaer(e: Beschaeftigt, w: SvWerteVoll): SvBeitraege {
  const kvBasis = Math.min(e.entgelt, w.bbgKv);
  const rvAv = Math.min(e.entgelt, w.bbgRvAv);
  const gesetzlich = e.kv.art === "gesetzlich" ? e.kv : null;
  return mitSummen({
    personengruppe: "beschaeftigt",
    bemessung: { kvPv: kvBasis, rvAv, arbeitnehmer: null },
    kv: gesetzlich ? haelftig(kvBasis, w.kv) : KEINE,
    kvZusatz: gesetzlich ? haelftig(kvBasis, gesetzlich.zusatzbeitrag) : KEINE,
    pv: gesetzlich ? pflege(Math.min(e.entgelt, w.bbgPv), e, w) : KEINE,
    rv: haelftig(rvAv, w.rv),
    av: haelftig(rvAv, w.av),
    umlagen: umlagen(rvAv, e, w),
    pauschsteuer: 0,
    ...(gesetzlich ? {} : { zuschuss: pkvZuschuss(e, w) }),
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
 * den Kinderlosenzuschlag (§ 2 Abs. 2 Satz 2, 5 und 6 BVV).
 */
export function uebergang(e: Beschaeftigt, w: SvWerteVoll): SvBeitraege {
  const unterGrenze = e.entgelt <= w.geringfuegigkeitsgrenze;
  const gesamt = unterGrenze ? beitrag(e.entgelt, w.faktorF) : uebergangGesamt(e.entgelt, w);
  const arbeitnehmer = unterGrenze ? 0 : uebergangArbeitnehmer(e.entgelt, w);
  const zusatzbeitrag = e.kv.art === "gesetzlich" ? e.kv.zusatzbeitrag : 0;
  const pvBasis = uebergangZweig(gesamt, arbeitnehmer, w.pv, e.sachsen ? w.pvAnSachsen - w.pv / 2 : 0);
  const zuschlag = e.pflege.kinderlosenzuschlag ? beitrag(gesamt, w.pvZuschlagKinderlos) : 0;
  const abschlag = beitrag(arbeitnehmer, abschlaege(e.pflege.kinderUnter25, w) * w.pvAbschlagJeKind);
  return mitSummen({
    personengruppe: "beschaeftigt",
    bemessung: { kvPv: gesamt, rvAv: gesamt, arbeitnehmer },
    kv: uebergangZweig(gesamt, arbeitnehmer, w.kv),
    kvZusatz: uebergangZweig(gesamt, arbeitnehmer, zusatzbeitrag),
    pv: { an: pvBasis.an + zuschlag - abschlag, ag: pvBasis.ag },
    rv: uebergangZweig(gesamt, arbeitnehmer, w.rv),
    av: uebergangZweig(gesamt, arbeitnehmer, w.av),
    umlagen: umlagen(gesamt, e, w),
    pauschsteuer: 0,
  });
}

/**
 * Ob für die Beschäftigung der Übergangsbereich gilt. Es entscheidet das regelmäßige Entgelt mit den vertraglichen
 * Sonderzahlungen, nicht der einzelne Monat (§ 20 Abs. 2 SGB IV); ausdrücklich abwählen lässt er sich für Fälle, in denen
 * die Summe mehrerer Beschäftigungen über 2.000 € liegt.
 */
const giltUebergang = (e: Beschaeftigt, regelmaessig: Cents, w: SvWerteVoll) => e.uebergangsbereich !== false && imUebergangsbereich(regelmaessig, w);

/** Beschäftigungen, die sich nicht rechnen lassen; der Text nennt den Grund */
export function nichtRechenbar(e: Beschaeftigt, w: SvWerteVoll): string | null {
  const regelmaessig = e.regelmaessigesEntgelt ?? e.entgelt;
  if (regelmaessig > 0 && regelmaessig <= w.geringfuegigkeitsgrenze) {
    return `Ein regelmäßiges Entgelt bis ${formatEuro(w.geringfuegigkeitsgrenze)} im Monat ist geringfügig. Lege die Beschäftigung als Minijob an.`;
  }
  if (giltUebergang(e, regelmaessig, w) && e.kv.art === "privat") {
    return "Eine private Krankenversicherung im Übergangsbereich (Midijob) rechnet OpenBuch nicht. Der Zuschuss des Arbeitgebers ist dafür nicht sicher geklärt.";
  }
  return null;
}

/** Beiträge eines Monats; über 2.000 € im einzelnen Monat gelten auch im Midijob die regulären Anteile (§ 20 Abs. 2a Satz 1 SGB IV) */
export function beschaeftigt(e: Beschaeftigt, w: SvWerteVoll): SvBeitraege {
  const uebergangMonat = giltUebergang(e, e.regelmaessigesEntgelt ?? e.entgelt, w) && e.entgelt <= w.uebergangsbereichBis;
  return uebergangMonat ? uebergang(e, w) : regulaer(e, w);
}
