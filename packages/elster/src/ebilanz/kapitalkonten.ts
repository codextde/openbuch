import type { Cents, EigenkapitalArt, Eigenkapitalkonto, GesellschafterRolle, Rechtsform } from "@haben/core";
import { EbilanzError } from "./taxonomie.ts";

/*
 * Gesellschafter und Kapitalkontenentwicklung (KKE) in der E-Bilanz einer Personengesellschaft: Pflicht für Wirtschaftsjahre ab
 * 2015 (BMF-Schreiben vom 28.09.2011, BStBl I S. 855, Rz. 20 und 21). Regeln: Technischer Leitfaden 6.9 und 6.10, Tz. B.14.3.1.19 bis
 * B.14.3.1.22 (Stammdaten) und B.19 (KKE). Die Tabelle hat je Gesellschafter und Kapitalkonto eine Spalte, dazu dieselben Werte für
 * alle Konten seiner Gruppe und für alle Konten. Eine Steuerbilanz nennt nur den Steuerbilanzwert (Tz. B.19.2).
 */

export interface EbilanzGesellschafter {
  /** Beteiligtennummer der Feststellungserklärung (Anlage FB), zugleich Gesellschafterschlüssel */
  nummer: number;
  name: string;
  rolle: GesellschafterRolle;
  person: "natuerlich" | "gesellschaft" | "koerperschaft";
  steuernummer13: string | null;
  idNr: string | null;
  anteil: { zaehler: number; nenner: number };
  sonderbilanz: boolean;
  ergaenzungsbilanz: boolean;
  konten: readonly Eigenkapitalkonto[];
}

interface Bausteine {
  fact: (name: string, value?: string | null) => string;
  group: (name: string, inner: string[]) => string[];
}

/** Gesellschaftergruppe nach der Rechtsform (Tz. B.14.3.1.22) */
function gruppe(rechtsform: Rechtsform | undefined, rolle: GesellschafterRolle): string {
  if (rolle === "teilhafter") return "limPartner";
  if (rechtsform === "ohg") return "genPartnerPersLiableOHG";
  return rechtsform === "kg" || rechtsform === "gmbh_co_kg" ? "genPartnerFullyLiable" : "genPartnerOther";
}

const PERSON = { natuerlich: "NPP", gesellschaft: "PG", koerperschaft: "KOER" } as const;

/** Je Gesellschafter ein Tupel; die Reihenfolge der Angaben gibt das Schema vor */
export function gesellschafterFacts(
  { fact, group }: Bausteine,
  gesellschafter: readonly EbilanzGesellschafter[],
  rechtsform: Rechtsform | undefined,
): string[] {
  const s = "company.id.shareholder";
  return gesellschafter.flatMap((g) =>
    group(s, [
      fact(`${s}.name`, g.name),
      fact(`${s}.id`, String(g.nummer)),
      ...group(`${s}.group`, [fact(`${s}.group.${gruppe(rechtsform, g.rolle)}`)]),
      // Eine Zahl braucht nach XBRL 2.1 (Tz. 4.6.2 und 4.6.3) Einheit und Genauigkeit
      `<de-gcd:genInfo.${s}.currentnumber contextRef="D-AKTJAHR" unitRef="PURE" decimals="0">${g.nummer}</de-gcd:genInfo.${s}.currentnumber>`,
      fact(`${s}.taxnumber`, g.steuernummer13),
      fact(`${s}.taxid`, g.idNr),
      fact(`${s}.WID`, null),
      ...group(`${s}.legalStatus`, [fact(`${s}.legalStatus.legalStatus.${PERSON[g.person]}`)]),
      ...group(`${s}.ShareDivideKey`, [
        fact(`${s}.ShareDivideKey.numerator`, String(g.anteil.zaehler)),
        fact(`${s}.ShareDivideKey.denominator`, String(g.anteil.nenner)),
      ]),
      fact(`${s}.SpecialBalanceRequired`, String(g.sonderbilanz)),
      fact(`${s}.extensionRequired`, String(g.ergaenzungsbilanz)),
    ]),
  );
}

const ALLE = "table.kke.allKindsOfEquityAccounts";
const GRUPPE = { vollhafter: `${ALLE}.unlimitedPartners`, teilhafter: `${ALLE}.limitedPartners` } as const;
/** Auch die Pflichteinlage des Kommanditisten steht im Festkapital, „Kommanditkapital“ ist seit 2022 gesperrt (label-guidance-de) */
const KONTO: Record<EigenkapitalArt, string> = { fest: "FK", variabel: "VK", verlust: "VVK", nichtEingefordert: "uncalledContributionsGenPartner" };

const ENDE = "table.kke.sumEquityAccounts.sumYearEnd";
/** Zeilen der Tabelle; Entnahmen stehen positiv, weil die Rechenregel sie abzieht */
const ZEILEN: readonly (readonly [string, (k: Eigenkapitalkonto) => Cents])[] = [
  [ENDE, (k) => k.ende],
  [`${ENDE}.begin`, (k) => k.anfang],
  [`${ENDE}.deposits`, (k) => k.einlagen],
  [`${ENDE}.withdrawals`, (k) => -k.entnahmen || 0],
  [`${ENDE}.capAdjust6bRes`, () => 0],
  [`${ENDE}.incomeShare`, (k) => k.ergebnis],
  [`${ENDE}.capitalMovements`, (k) => k.umbuchungen],
  [`${ENDE}.capitalAdjustmentOther`, () => 0],
];

const decimal = (cents: Cents) => `${cents < 0 ? "-" : ""}${Math.trunc(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

const summe = (konten: readonly Eigenkapitalkonto[], feld: Exclude<keyof Eigenkapitalkonto, "art">) => konten.reduce((s, k) => s + k[feld], 0);

export function kapitalkontenXml(gesellschafter: readonly EbilanzGesellschafter[], entity: string, wj: { von: string; bis: string }): string[] {
  const zeitraum = `<xbrli:period><xbrli:startDate>${wj.von}</xbrli:startDate><xbrli:endDate>${wj.bis}</xbrli:endDate></xbrli:period>`;
  return gesellschafter.flatMap((g) => {
    const spalten: [string, readonly Eigenkapitalkonto[]][] = [
      ...g.konten.map((k): [string, Eigenkapitalkonto[]] => [`${GRUPPE[g.rolle]}.${KONTO[k.art]}`, [k]]),
      [GRUPPE[g.rolle], g.konten],
      [ALLE, g.konten],
    ];
    return spalten.flatMap(([spalte, konten]) => {
      const id = `D-KKE-${g.nummer}${spalte.slice(ALLE.length)}`;
      const scenario = [
        `<xbrldi:explicitMember dimension="de-gaap-ci:dim_kindsOfEquityAccounts">de-gaap-ci:${spalte}</xbrldi:explicitMember>`,
        `<xbrldi:typedMember dimension="de-gaap-ci:dim_partnerKey"><de-gaap-ci:dim_keyType>${g.nummer}</de-gaap-ci:dim_keyType></xbrldi:typedMember>`,
        `<xbrldi:explicitMember dimension="de-gaap-ci:dim_taxTrans">de-gaap-ci:dim_taxBal</xbrldi:explicitMember>`,
      ];
      return [
        `<xbrli:context id="${id}">${entity}${zeitraum}<xbrli:scenario>${scenario.join("")}</xbrli:scenario></xbrli:context>`,
        ...ZEILEN.map(([name, wert]) => {
          const betrag = konten.reduce((s, k) => s + wert(k), 0);
          return `<de-gaap-ci:${name} contextRef="${id}" unitRef="EUR" decimals="2">${decimal(betrag)}</de-gaap-ci:${name}>`;
        }),
      ];
    });
  });
}

/** Rechenregeln, die ERiC zwischen Kapitalkonten, Bilanz, GuV und Betriebsvermögensvergleich prüft (Tz. B.14.3.2.3.2, B.19.4) */
export function kapitalkontenPruefen(gesellschafter: readonly EbilanzGesellschafter[], summen: ReadonlyMap<string, Cents>): void {
  const konten = gesellschafter.flatMap((g) => g.konten);
  const wert = (position: string) => summen.get(position) ?? 0;
  const gleich = (was: string, kapital: Cents, bilanz: Cents) => {
    if (kapital !== bilanz) throw new EbilanzError(`Die Kapitalkonten der Gesellschafter ergeben ${was} ${decimal(kapital)}, die Bilanz ${decimal(bilanz)}`);
  };
  gleich("als Ergebnis", summe(konten, "ergebnis"), wert("is.netIncome"));
  gleich("zu Beginn", summe(konten, "anfang"), wert("BVV.profitLoss.assetsPreviousYear.assets"));
  gleich("am Ende", summe(konten, "ende"), wert("bs.eqLiab.equity") - wert("bs.ass.deficitNotCoveredByCapital"));
  if (summe(konten, "umbuchungen") !== 0) throw new EbilanzError("Umbuchungen zwischen den Kapitalkonten gleichen sich nicht aus");
  if (!gesellschafter.some((g) => g.rolle === "vollhafter"))
    throw new EbilanzError("Die E-Bilanz braucht mindestens einen persönlich haftenden Gesellschafter");
  const anteile = gesellschafter.reduce((s, g) => s + g.anteil.zaehler / g.anteil.nenner, 0);
  if (anteile < 1 - 1e-9) throw new EbilanzError("Die Beteiligungsschlüssel der Gesellschafter ergeben zusammen kein Ganzes");
}
