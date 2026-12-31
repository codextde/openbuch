import { pauschalBesteuert } from "../lohnabrechnung/pauschal.ts";
import { beitragspflichtig } from "../lohnabrechnung/posten.ts";
import { svEingabe } from "../lohnabrechnung/sv-eingabe.ts";
import type { LohnabrechnungEingabe, LohnStammdaten } from "../lohnabrechnung/typen.ts";
import type { Abrechnungszeitraum } from "../lohnabrechnung/zeitraum.ts";
import { monatsgrenzen, monatsname } from "../lohnabrechnung/kalender.ts";
import { type Cents, formatEuro } from "../money.ts";
import { type SvBeitraege, type SvErgebnis, sozialversicherung } from "../sozialversicherung/index.ts";
import { KEINE, mitSummen } from "../sozialversicherung/typen.ts";

/*
 * Einmaliges in einem Kalenderjahr nach dem Austritt, etwa eine Urlaubsabgeltung im Februar. Im Jahr der Zahlung gibt es keinen
 * Entgeltabrechnungszeitraum, dem es nach § 23a Abs. 2 SGB IV zuzuordnen wäre, und keine anteilige Beitragsbemessungsgrenze:
 * Bis zum 31. März gehört es deshalb ganz zum letzten Abrechnungszeitraum des Vorjahres (Abs. 4 Satz 1), sofern dort eine
 * Beschäftigung bestand; sonst ist es beitragsfrei (ebenso Haufe, Einmalzahlungen, 2.5). Die Steuer folgt dem Jahr des Zuflusses
 * (§ 38a Abs. 1 Satz 3 EStG) mit den Merkmalen zum Ende des Monats der Zahlung (R 39b.6 Abs. 3 LStR).
 */

/** Die Beschäftigung endete in einem früheren Kalenderjahr */
export const jahrNachAustritt = (austritt: string | null, jahr: number): boolean => austritt !== null && austritt < `${jahr}-01-01`;

/** Eine Zahlung in diesem Monat ist beitragsfrei, weil ihr kein Abrechnungszeitraum gehört */
export const beitragsfreiNachAustritt = (austritt: string | null, jahr: number, monat: number): boolean =>
  jahrNachAustritt(austritt, jahr) && (monat > 3 || jahrNachAustritt(austritt, jahr - 1));

/**
 * Sozialversicherungsbrutto auf Abrechnung und Lohnjournal: 0 für beitragsfreien Lohn, kurzfristig, im Praktikum oder nach dem Austritt.
 * Die gespeicherte Abrechnung hält ihn trotzdem fest, denn Umlagen und Unfallversicherung brauchen ihn.
 */
export const ausgewiesenesSvBrutto = (a: { jahr: number; monat: number; svBrutto: Cents; lohn: LohnStammdaten }): Cents =>
  beitragspflichtig(a.lohn) && !beitragsfreiNachAustritt(a.lohn.austritt, a.jahr, a.monat) ? a.svBrutto : 0;

/** Die Pauschsteuer im Minijob erfasst nur beitragspflichtigen Lohn (R 40a.2 Satz 3 und 4 LStR); beitragsfrei folgt er den ELStAM */
export const steuerNachAustritt = (s: LohnStammdaten, jahr: number, monat: number): LohnStammdaten =>
  s.art === "minijob" && beitragsfreiNachAustritt(s.austritt, jahr, monat) ? { ...s, minijob: { ...s.minijob, pauschsteuer: false } } : s;

const OHNE_BEITRAEGE = (personengruppe: SvBeitraege["personengruppe"]): SvBeitraege =>
  mitSummen({
    personengruppe,
    bemessung: { kvPv: 0, rvAv: 0, arbeitnehmer: null },
    kv: KEINE,
    kvZusatz: KEINE,
    pv: KEINE,
    rv: KEINE,
    av: KEINE,
    umlagen: { u1: 0, u2: 0, insolvenzgeld: 0 },
    pauschsteuer: 0,
  });

const nicht = (meldung: string): SvErgebnis => ({ ok: false, grund: "nicht-unterstuetzt", meldung });

/** Beiträge auf Einmaliges in einem Jahr nach dem Austritt */
export function svNachAustritt(e: LohnabrechnungEingabe, betrag: Cents, z: Abrechnungszeitraum): SvErgebnis {
  const eingabe = svEingabe(e, 0, betrag, z);
  if (betrag === 0 || eingabe.personengruppe === "ggf") return { ok: true, ...OHNE_BEITRAEGE(eingabe.personengruppe) };
  if (beitragsfreiNachAustritt(e.stammdaten.austritt, e.jahr, e.monat)) return { ok: true, ...OHNE_BEITRAEGE(eingabe.personengruppe) };
  if (eingabe.personengruppe === "kurzfristig") {
    return nicht("Eine Zahlung bis März nach einer kurzfristigen Beschäftigung im Vorjahr rechnet OpenBuch nicht. Lass den Monat extern abrechnen.");
  }
  if (eingabe.personengruppe === "minijob") {
    // Ob es ein Minijob war, entscheidet sich nicht mehr neu: Die Beurteilung geht der Beschäftigung voraus
    const { jahr: _, einmalzahlung, ...minijob } = eingabe;
    const mitZahlung = einmalzahlung && { ...minijob, einmalzahlung: { ...einmalzahlung, vereinbart: true } };
    const [damals, heute] = [sozialversicherung(e.jahr - 1, mitZahlung || minijob), sozialversicherung(e.jahr, mitZahlung || minijob)];
    if (!damals.ok) return damals;
    if (!heute.ok) return heute;
    const { ok: _ok, arbeitnehmer: _an, arbeitgeber: _ag, einmalig, ...beitraege } = damals;
    // Beiträge mit den Sätzen des Vorjahres, die Pauschsteuer mit dem Satz des Zuflusses
    return {
      ok: true,
      ...mitSummen({ ...beitraege, pauschsteuer: heute.pauschsteuer, ...(einmalig ? { einmalig: { ...einmalig, vorjahr: e.jahr - 1 } } : {}) }),
    };
  }
  const sv = sozialversicherung(e.jahr, eingabe);
  if (sv.ok && eingabe.kv.art === "privat" && (sv.einmalig?.kvPv ?? 0) > 0) {
    return nicht(
      "Bei privater Krankenversicherung lag das Gehalt des Vorjahres unter der Beitragsbemessungsgrenze der Krankenversicherung. Dann ändert die Zahlung auch den Zuschuss des Arbeitgebers; das rechnet OpenBuch nicht. Lass den Monat extern abrechnen.",
    );
  }
  return sv;
}

/** Tag des Jahres mit zwölf Monaten zu 30 Tagen, das Ende eines Monats als 30 */
const jahrestag = (iso: string): number => {
  const [jahr, monat, tag] = iso.split("-").map(Number) as [number, number, number];
  return (monat - 1) * 30 + (iso === monatsgrenzen(jahr, monat).letzter ? 30 : tag);
};

/**
 * Lohn vom Austritt bis zum Jahresende für die Steuer auf Einmaliges danach (R 39b.6 Abs. 3 LStR): nach der Angabe der Person, sonst der
 * laufende Lohn dieses Jahres hochgerechnet. Sonstige Bezüge werden nicht hochgerechnet (Abs. 2 Satz 3 und 4).
 */
export function lohnNachAustritt(e: LohnabrechnungEingabe): Cents {
  const { eintritt, austritt } = e.stammdaten;
  if (e.nachAustritt !== undefined || !e.jahresstand || austritt === null || jahrNachAustritt(austritt, e.jahr)) return e.nachAustritt ?? 0;
  const laufend = Math.max(e.jahresstand.arbeitslohn - (e.jahresstand.sonstige ?? 0), 0);
  const bis = jahrestag(austritt);
  const davor = eintritt < `${e.jahr}-01-01` ? 0 : Math.min(jahrestag(eintritt), bis) - 1;
  return Math.round((laufend * (360 - bis)) / (bis - davor));
}

const datum = (iso: string) => iso.split("-").reverse().join(".");

/** Was bei einer Zahlung nach dem Austritt zu beachten ist */
export function nachAustrittHinweise(e: LohnabrechnungEingabe, z: Abrechnungszeitraum): string[] {
  const { stammdaten: s, jahr, monat } = e;
  if (s.austritt === null || s.austritt >= monatsgrenzen(jahr, monat).erster || z.tage > 0) return [];
  const mitMerkmalen = !pauschalBesteuert(s);
  const spaeter = jahrNachAustritt(s.austritt, jahr);
  const hochgerechnet = mitMerkmalen && e.nachAustritt === undefined ? lohnNachAustritt(e) : 0;
  return [
    ...(hochgerechnet > 0
      ? [
          `Was die Person ${jahr} nach dem Austritt verdient, ist nicht eingetragen. Für die Steuer ist ihr Lohn bis ${monatsname(jahr, Number(s.austritt.slice(5, 7)))} deshalb aufs Jahr hochgerechnet: ${formatEuro(hochgerechnet)} dazu (R 39b.6 Abs. 3 LStR). Frag sie und trag es am Bezug ein, 0 ohne weiteren Lohn, etwa in der Rente.`,
        ]
      : []),
    ...(spaeter && mitMerkmalen
      ? [
          `Die Beschäftigung endete am ${datum(s.austritt)}, versteuert wird im Jahr der Zahlung. Es gelten die Steuermerkmale zum Ende des Monats (R 39b.6 Abs. 3 LStR): Melde die Person dafür noch einmal bei ELStAM an und wieder ab. Arbeitet sie schon woanders, ist es Steuerklasse VI.`,
        ]
      : []),
    ...(s.art !== "ggf" && beitragsfreiNachAustritt(s.austritt, jahr, monat)
      ? ["Beitragsfrei in der Sozialversicherung: Im Jahr der Zahlung gab es keinen Abrechnungszeitraum mehr, dem sie gehört (§ 23a Abs. 2 und 4 SGB IV)."]
      : []),
  ];
}
