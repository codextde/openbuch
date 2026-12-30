import { einzelunternehmerVortrag } from "../inhaberkapital.ts";
import type { Cents } from "../money.ts";
import type { Kontenrahmen } from "../posting.ts";
import { isEinzelunternehmen, isPersonengesellschaft, type Rechtsform } from "../rechtsform.ts";
import { carriesForward, carryForward, type KontoSaldo } from "../vortrag.ts";
import {
  ERGEBNISVORTRAG,
  GESELLSCHAFTERKONTEN,
  type GesellschafterRolle,
  type Kapitalkonto,
  KAPITALKONTEN,
  teilhafterKonto,
  verguetungsart,
  vollhafterPrivatkonto,
} from "./gesellschafterkonten.ts";

/*
 * Kapital einer Personengesellschaft über den Jahreswechsel und je Gesellschafter. Gewinnanteile, Entnahmen und Einlagen
 * verändern den Kapitalanteil (§ 120 Abs. 2 HGB); im neuen Jahr stehen sie auf dem Kapitalkonto selbst.
 */

/** Wo ein Konto im Kapital steht: Kapitalkonto oder ausstehende Einlage */
export type KapitalStelle = Kapitalkonto | "konto3" | "ausstehend" | "nichtEingefordert";
export interface KapitalZuordnung {
  rolle: GesellschafterRolle;
  stelle: KapitalStelle;
  /** Gewinn- oder Verlustanteil des Jahres („Anteil für Konto …“) */
  anteil?: true;
  /** Laufende Entnahmen und Einlagen des Jahres */
  privat?: true;
}

/** Reihenfolge und Namen auf der Seite und in der Übergabe */
export const KAPITAL_STELLEN: readonly KapitalStelle[] = ["fest", "nichtEingefordert", "variabel", "verlust", "konto3", "darlehen", "ausstehend"];

export function stellenName(stelle: KapitalStelle, rolle: GesellschafterRolle): string {
  if (stelle === "ausstehend") return "Ausstehende Einlage";
  if (stelle === "nichtEingefordert") return "Nicht eingeforderte Einlage";
  if (stelle === "konto3") return "Kapitalkonto III";
  return KAPITALKONTEN[stelle][rolle];
}

const ROLLEN = ["vollhafter", "teilhafter"] as const satisfies readonly GesellschafterRolle[];
const ARTEN = ["fest", "variabel", "verlust", "darlehen"] as const satisfies readonly Kapitalkonto[];

/** Kapitalkonto III und die Anteile der Klasse 9, die nur aus übernommenen Buchhaltungen kommen */
const WEITERE: Record<Kontenrahmen, Record<string, KapitalZuordnung>> = {
  SKR03: {
    "9810": { rolle: "vollhafter", stelle: "konto3" },
    "9840": { rolle: "teilhafter", stelle: "konto3" },
    "9550": { rolle: "vollhafter", stelle: "konto3", anteil: true },
    "9780": { rolle: "teilhafter", stelle: "konto3", anteil: true },
    "9530": { rolle: "teilhafter", stelle: "ausstehend", anteil: true },
    "9540": { rolle: "vollhafter", stelle: "ausstehend", anteil: true },
    "9146": { rolle: "vollhafter", stelle: "variabel" },
    "9147": { rolle: "teilhafter", stelle: "variabel" },
  },
  SKR04: {
    "9810": { rolle: "vollhafter", stelle: "konto3" },
    "9840": { rolle: "teilhafter", stelle: "konto3" },
    "9530": { rolle: "vollhafter", stelle: "konto3", anteil: true },
    "9780": { rolle: "teilhafter", stelle: "konto3", anteil: true },
    "9590": { rolle: "teilhafter", stelle: "ausstehend", anteil: true },
    "9540": { rolle: "vollhafter", stelle: "ausstehend", anteil: true },
    "9146": { rolle: "vollhafter", stelle: "variabel" },
    "9147": { rolle: "teilhafter", stelle: "variabel" },
  },
};

const FESTE: Record<Kontenrahmen, ReadonlyMap<string, KapitalZuordnung>> = { SKR03: feste("SKR03"), SKR04: feste("SKR04") };

function feste(kontenrahmen: Kontenrahmen): ReadonlyMap<string, KapitalZuordnung> {
  const map = new Map<string, KapitalZuordnung>(Object.entries(WEITERE[kontenrahmen]));
  for (const rolle of ROLLEN) {
    const konten = GESELLSCHAFTERKONTEN[kontenrahmen][rolle];
    for (const stelle of [...ARTEN, "ausstehend", "nichtEingefordert"] as const) map.set(konten[stelle], { rolle, stelle });
    for (const stelle of ARTEN) map.set(konten.anteil[stelle], { rolle, stelle, anteil: true });
  }
  return map;
}

/** Stelle eines Kontos im Kapital der Gesellschafter; null = kein Kapitalkonto */
export function kapitalZuordnung(kontenrahmen: Kontenrahmen, account: string): KapitalZuordnung | null {
  const fest = FESTE[kontenrahmen].get(account);
  if (fest) return fest;
  // Entnahmen und Einlagen: beim Vollhafter Eigenkapital, beim Kommanditisten Fremdkapital (1900/2500) oder Eigenkapital (9400)
  if (vollhafterPrivatkonto(kontenrahmen, account) !== null) return { rolle: "teilhafter", stelle: "darlehen", privat: true };
  if (teilhafterKonto(kontenrahmen, account) !== account) return { rolle: "vollhafter", stelle: "variabel", privat: true };
  if (/^94\d\d$/.test(account)) return { rolle: "teilhafter", stelle: "konto3", privat: true };
  return null;
}

/** Konten, zu denen eine Person gehört: Kapital, Entnahmen, Einlagen und Vergütungen an Mitunternehmer */
export const gehoertGesellschafter = (kontenrahmen: Kontenrahmen, account: string): boolean =>
  kapitalZuordnung(kontenrahmen, account) !== null || verguetungsart(kontenrahmen, account) !== null;

/** Gegenseite der Ergebnisverwendung, hebt sich mit dem Jahresergebnis auf */
export const istErgebnisverwendung = (account: string): boolean => /^9[67]\d\d$/.test(account) && account !== "9780" && !/^979[1-8]$/.test(account);

/** Konto, auf dem der Saldo im neuen Jahr steht */
export function vortragskonto(kontenrahmen: Kontenrahmen, account: string): string {
  const z = kapitalZuordnung(kontenrahmen, account);
  if (!z || !(z.anteil || z.privat)) return account;
  return z.stelle === "konto3" ? (z.rolle === "vollhafter" ? "9810" : "9840") : GESELLSCHAFTERKONTEN[kontenrahmen][z.rolle][z.stelle];
}

/** Einlagen und Entnahmen auf dem Verrechnungskonto, zu dem sie gehören: Zusammen sind sie eine Forderung oder eine Schuld */
export function verrechnungZusammen(kontenrahmen: Kontenrahmen, salden: readonly KontoSaldo[]): KontoSaldo[] {
  const je = new Map<string, Cents>();
  for (const { account, saldo } of salden) {
    const konto = kapitalZuordnung(kontenrahmen, account)?.stelle === "darlehen" ? vortragskonto(kontenrahmen, account) : account;
    je.set(konto, (je.get(konto) ?? 0) + saldo);
  }
  return [...je].map(([account, saldo]) => ({ account, saldo }));
}

/**
 * Saldenvortrag einer Personengesellschaft: Gewinnanteile, Entnahmen und Einlagen gehen auf die Kapitalkonten. Was vom
 * Ergebnis nicht verteilt ist, steht als Gewinn- oder Verlustvortrag vor Verwendung im Eigenkapital.
 */
export function personengesellschaftVortrag(kontenrahmen: Kontenrahmen, salden: readonly KontoSaldo[]): Map<string, Cents> {
  const vortrag = new Map<string, Cents>();
  const add = (account: string, saldo: Cents) => vortrag.set(account, (vortrag.get(account) ?? 0) + saldo);
  const imErgebnis = (account: string) => !carriesForward(kontenrahmen, account) || istErgebnisverwendung(account);
  for (const { account, saldo } of salden) if (!imErgebnis(account)) add(vortragskonto(kontenrahmen, account), saldo);
  const ergebnis = salden.filter(({ account }) => imErgebnis(account)).reduce((summe, { saldo }) => summe + saldo, 0);
  const { gewinn, verlust } = ERGEBNISVORTRAG[kontenrahmen];
  if (ergebnis !== 0) add(ergebnis < 0 ? gewinn : verlust, ergebnis);
  return new Map([...vortrag].filter(([, saldo]) => saldo !== 0));
}

/** Entwicklung eines Kontos im Jahr, Beträge aus Sicht des Gesellschafters: Guthaben positiv */
export interface Kontenentwicklung {
  anfang: Cents;
  einlagen: Cents;
  entnahmen: Cents;
  ergebnis: Cents;
  /** Zwischen den Konten desselben Gesellschafters */
  umbuchungen: Cents;
  ende: Cents;
}

export interface KapitalZeile {
  /** Buchung, zu der die Zeile gehört */
  entry: string;
  account: string;
  /** Soll − Haben */
  saldo: Cents;
  /** Vor dem Jahr oder Eröffnung des Jahres */
  anfang: boolean;
}

const LEER: Kontenentwicklung = { anfang: 0, einlagen: 0, entnahmen: 0, ergebnis: 0, umbuchungen: 0, ende: 0 };
/** Eigenkapital des Gesellschafters; Darlehen und Verrechnung sind Fremdkapital, eingeforderte Einlagen eine Forderung */
export const EIGENKAPITAL_STELLEN: readonly KapitalStelle[] = ["fest", "variabel", "verlust", "konto3", "nichtEingefordert"];

/**
 * Kapitalkontenentwicklung eines Gesellschafters aus den Zeilen seiner Buchungen. Bewegt eine Buchung mehrere seiner Konten
 * gegeneinander, ist der ausgeglichene Teil eine Umbuchung und nur der Rest eine Einlage oder Entnahme.
 */
export function kapitalkontenentwicklung(kontenrahmen: Kontenrahmen, zeilen: readonly KapitalZeile[]): Map<KapitalStelle, Kontenentwicklung> {
  const konten = new Map<KapitalStelle, Kontenentwicklung>();
  const add = (stelle: KapitalStelle, feld: keyof Kontenentwicklung, betrag: Cents) => {
    if (betrag === 0) return;
    const bisher = konten.get(stelle) ?? LEER;
    konten.set(stelle, { ...bisher, [feld]: bisher[feld] + betrag, ende: bisher.ende + betrag });
  };
  const bewegungen = new Map<string, Map<KapitalStelle, Cents>>();
  for (const { entry, account, saldo, anfang } of zeilen) {
    const z = kapitalZuordnung(kontenrahmen, account);
    if (!z) continue;
    if (anfang) add(z.stelle, "anfang", -saldo);
    else if (z.anteil) add(z.stelle, "ergebnis", -saldo);
    else {
      const buchung = bewegungen.get(entry) ?? new Map<KapitalStelle, Cents>();
      buchung.set(z.stelle, (buchung.get(z.stelle) ?? 0) - saldo);
      bewegungen.set(entry, buchung);
    }
  }
  for (const buchung of bewegungen.values()) {
    const plus = [...buchung.values()].filter((b) => b > 0).reduce((s, b) => s + b, 0);
    const minus = -[...buchung.values()].filter((b) => b < 0).reduce((s, b) => s + b, 0);
    // let: der gegeneinander gebuchte Teil wird der Reihe nach auf die Konten jeder Seite verteilt
    let offen = { plus: Math.min(plus, minus), minus: Math.min(plus, minus) };
    for (const [stelle, betrag] of buchung) {
      const seite = betrag > 0 ? "plus" : "minus";
      const um = Math.min(Math.abs(betrag), offen[seite]);
      offen = { ...offen, [seite]: offen[seite] - um };
      add(stelle, "umbuchungen", Math.sign(betrag) * um);
      add(stelle, betrag > 0 ? "einlagen" : "entnahmen", betrag - Math.sign(betrag) * um);
    }
  }
  return konten;
}

/** Eigenkapital eines Gesellschafters aus seinen Konten zu Beginn oder Ende des Jahres */
export const eigenkapital = (konten: ReadonlyMap<KapitalStelle, Kontenentwicklung>, feld: keyof Kontenentwicklung = "ende"): Cents =>
  EIGENKAPITAL_STELLEN.reduce((summe, stelle) => summe + (konten.get(stelle)?.[feld] ?? 0), 0);

/** Saldenvortrag nach der Rechtsform: Inhaber, Gesellschafter mit Kapitalkonten oder Körperschaft */
export function bilanzVortrag(rechtsform: Rechtsform, kontenrahmen: Kontenrahmen, salden: readonly KontoSaldo[]): Map<string, Cents> {
  if (isEinzelunternehmen(rechtsform)) return einzelunternehmerVortrag(kontenrahmen, salden);
  return (isPersonengesellschaft(rechtsform) ? personengesellschaftVortrag : carryForward)(kontenrahmen, salden);
}
