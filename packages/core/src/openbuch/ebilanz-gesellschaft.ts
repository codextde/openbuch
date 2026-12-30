import type { EbilanzZuordnung } from "../ebilanz.ts";
import type { Cents } from "../money.ts";
import type { Kontenrahmen } from "../posting.ts";
import { type GesellschafterRolle, verguetungsart } from "./gesellschafterkonten.ts";
import { EIGENKAPITAL_STELLEN, type KapitalStelle, kapitalZuordnung, type Kontenentwicklung } from "./gesellschafterkapital.ts";

/*
 * Personengesellschaft in der E-Bilanz (HGB-Taxonomien 6.9 und 6.10, legalFormPG): Kapital, Forderungen und Verbindlichkeiten je
 * Gesellschafter, Vergütungen an Mitunternehmer und die Entwicklung der Eigenkapitalkonten für die Tabelle KKE.
 */

const OC = "is.netIncome.regular.operatingTC.otherCost";
const STAFF = "is.netIncome.regular.operatingTC.staff";

/** Sozialabgaben und Altersversorgung, Haftungsvergütung (SKR03 Art.-Nr. 11174, SKR04 Art.-Nr. 11175) */
const SOZIAL = new Set(["4137", "4168", "6118", "6148"]);
const HAFTUNG = new Set(["4949", "6824"]);
const VERGUETUNG = {
  taetigkeit: `${STAFF}.salaries.salariedPartnersEStG15`,
  darlehen: "is.netIncome.regular.fin.netInterest.expenses.regularInterest.partners",
  unbeweglich: `${OC}.leaseFix.partners`,
  beweglich: `${OC}.leaseMoveable.partners`,
  rechte: `${OC}.otherRemunerationPartners`,
} as const;

/** Position, die bei einer Personengesellschaft statt der allgemeinen gilt; sonst dieselbe */
export function gesellschaftPosition(kontenrahmen: Kontenrahmen, { account, position }: Pick<EbilanzZuordnung, "account" | "position">): string {
  const art = verguetungsart(kontenrahmen, account);
  if (art === "taetigkeit" && SOZIAL.has(account)) return `${STAFF}.social.socExp.partnersEStG15`;
  if (art === "taetigkeit" && HAFTUNG.has(account)) return `${OC}.liabilityRemunerationPartners`;
  if (art) return VERGUETUNG[art];
  // Verwaltungsaufwand gibt es nur bei Körperschaften; Bürobedarf, Zeitschriften und Bücher nennt die Taxonomie bei den „anderen
  // ordentlichen“ Aufwendungen (label-guidance-de 6.9 und 6.10)
  return position === `${OC}.administration` ? `${OC}.otherOrdinary` : position;
}

export interface Kapitalperson {
  rolle: GesellschafterRolle;
  /** Salden (Soll − Haben) ihrer Kapitalkonten am Ende des Jahres */
  salden: readonly { account: string; saldo: Cents }[];
}

const HAFTEND = { vollhafter: "unlimited", teilhafter: "limited" } as const;
const FEHLBETRAG = "bs.ass.deficitNotCoveredByCapital";

function kapitalposition(rolle: GesellschafterRolle, stelle: KapitalStelle, negativ: { kapital: boolean; verrechnung: boolean }): string {
  const haftend = HAFTEND[rolle];
  const gross = rolle === "vollhafter" ? "Unlimited" : "Limited";
  if (stelle === "ausstehend") return `bs.ass.currAss.receiv.unpaidCapitalPartners.${haftend}Liable`;
  if (stelle === "darlehen")
    return negativ.verrechnung ? `bs.ass.currAss.receiv.shareholders.${haftend}Liable` : `bs.eqLiab.liab.shareholders.${haftend}Partner`;
  // Ein negativer Kapitalanteil steht auf der Aktivseite (§ 264c Abs. 2 Satz 5 und 6 HGB), mit seiner nicht eingeforderten Einlage
  if (negativ.kapital)
    return stelle === "nichtEingefordert" ? `${FEHLBETRAG}.unpaidContribution${gross}LiablelPartner` : `${FEHLBETRAG}.loss${gross}LiablePartnerS`;
  return `bs.eqLiab.equity.subscribed.${haftend}LiablePartners${stelle === "nichtEingefordert" ? ".unpaidCap" : ""}`;
}

/** Kapitalkonten auf ihren Positionen; ob ein Kapitalanteil oder eine Verrechnung negativ ist, entscheidet jede Person für sich */
export function kapitalpositionen(kontenrahmen: Kontenrahmen, personen: readonly Kapitalperson[]): EbilanzZuordnung[] {
  const je = new Map<string, EbilanzZuordnung>();
  for (const { rolle, salden } of personen) {
    const konten = salden.flatMap(({ account, saldo }) => {
      const z = kapitalZuordnung(kontenrahmen, account);
      return z && saldo !== 0 ? [{ account, saldo, stelle: z.stelle }] : [];
    });
    const summe = (stellen: readonly KapitalStelle[]) => konten.reduce((s, k) => s + (stellen.includes(k.stelle) ? k.saldo : 0), 0);
    const negativ = { kapital: summe(EIGENKAPITAL_STELLEN) > 0, verrechnung: summe(["darlehen"]) > 0 };
    for (const { account, saldo, stelle } of konten) {
      const position = kapitalposition(rolle, stelle, negativ);
      const bisher = je.get(`${account} ${position}`)?.saldo ?? 0;
      je.set(`${account} ${position}`, { account, position, saldo: bisher + saldo });
    }
  }
  return [...je.values()].filter((z) => z.saldo !== 0);
}

/** Kapitalkonten der Tabelle: Festkapital, variables Kapital (I bis III zusammengefasst), Verlustvortrag, nicht eingeforderte Einlage */
export type EigenkapitalArt = "fest" | "variabel" | "verlust" | "nichtEingefordert";
export type Eigenkapitalkonto = Kontenentwicklung & { art: EigenkapitalArt };

const ARTEN: readonly [EigenkapitalArt, readonly KapitalStelle[]][] = [
  ["fest", ["fest"]],
  ["variabel", ["variabel", "konto3"]],
  ["verlust", ["verlust"]],
  ["nichtEingefordert", ["nichtEingefordert"]],
];
const FREMD: readonly KapitalStelle[] = ["darlehen", "ausstehend"];
const FELDER = ["anfang", "einlagen", "entnahmen", "ergebnis", "umbuchungen", "ende"] as const satisfies readonly (keyof Kontenentwicklung)[];

/**
 * Entwicklung der Eigenkapitalkonten eines Gesellschafters. Die Tabelle endet am Eigenkapital: Ein Gewinnanteil auf dem Darlehens- oder
 * Verrechnungskonto ist Ergebnis und zugleich Entnahme, eine Umbuchung dorthin eine Entnahme, von dort eine Einlage.
 */
export function eigenkapitalkonten(konten: Partial<Record<KapitalStelle, Kontenentwicklung>>): Eigenkapitalkonto[] {
  const werte = ARTEN.map(([art, stellen]) => ({
    art,
    ...(Object.fromEntries(FELDER.map((feld) => [feld, stellen.reduce((s, stelle) => s + (konten[stelle]?.[feld] ?? 0), 0)])) as Record<
      keyof Kontenentwicklung,
      Cents
    >),
  }));
  const variabel = werte[1]!;
  const fremdesErgebnis = FREMD.reduce((s, stelle) => s + (konten[stelle]?.ergebnis ?? 0), 0);
  variabel.ergebnis += fremdesErgebnis;
  if (fremdesErgebnis > 0) variabel.entnahmen -= fremdesErgebnis;
  else variabel.einlagen -= fremdesErgebnis;
  // let: was zwischen Eigen- und Fremdkapital umgebucht ist, geht der Reihe nach von den Konten derselben Richtung ab
  let offen = werte.reduce((s, k) => s + k.umbuchungen, 0);
  for (const k of werte) {
    const teil = Math.sign(k.umbuchungen) === Math.sign(offen) ? Math.sign(offen) * Math.min(Math.abs(offen), Math.abs(k.umbuchungen)) : 0;
    offen -= teil;
    k.umbuchungen -= teil;
    if (teil > 0) k.einlagen += teil;
    else k.entnahmen += teil;
  }
  // Jeder Gesellschafter braucht ein Konto in der Tabelle (Technischer Leitfaden 6.9, Tz. B.19.3)
  return werte.filter((k) => k.art === "fest" || FELDER.some((feld) => k[feld] !== 0));
}
