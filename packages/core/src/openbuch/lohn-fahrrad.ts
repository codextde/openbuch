import type { Lohnposten } from "../lohnarten.ts";
import type { RegelmaessigeBezuege } from "../lohnabrechnung/typen.ts";
import { type Cents, formatEuro } from "../money.ts";
import { roundedListPrice } from "../private-use.ts";
import { nutzungsentgeltPosten, sachbezugUmsatz } from "./lohn-dienstwagen.ts";

/*
 * Betriebliches Fahrrad oder Pedelec bis 25 km/h zur privaten Nutzung (Gleich lautende Ländererlasse v. 9.1.2020, BStBl I S. 174):
 *
 * - Zusätzlich zum Lohn überlassen ist es steuerfrei (§ 3 Nr. 37 EStG) und damit beitragsfrei (§ 1 Abs. 1 Satz 1 Nr. 1 SvEV).
 * - Gegen einen Teil des Lohns: im Monat 1 % von einem Viertel der Preisempfehlung mit Umsatzsteuer, das Viertel auf volle 100 € abgerundet,
 *   wenn das Rad ab 2019 und vor 2031 zum ersten Mal überlassen ist (Rn. 2), sonst 1 % des Ganzen (Rn. 1). Wege zur Arbeit sind darin
 *   enthalten; die Freigrenze von 50 € gilt nicht (Rn. 3).
 * - Mit Kennzeichen oder Versicherung, also schneller als 25 km/h, ist es ein Kraftfahrzeug und gehört zum Dienstwagen (Rn. 6).
 * - Umsatzsteuer: 1 % der auf 100 € abgerundeten Preisempfehlung als Bruttowert, unter 500 € keine (UStAE 15.24 Abs. 3).
 */

export interface LohnFahrrad {
  bezeichnung: string;
  /** Unverbindliche Preisempfehlung bei Inbetriebnahme mit Zubehör und Umsatzsteuer */
  preis: Cents;
  /** Überlassen ab und bis, JJJJ-MM-TT; angefangene Monate zählen voll */
  ab: string;
  bis: string | null;
  /** Zusätzlich zum ohnehin geschuldeten Lohn überlassen (§ 3 Nr. 37, § 8 Abs. 4 EStG) */
  zusaetzlich: boolean;
  /** Um so viel sinkt der Barlohn im Monat (Gehaltsumwandlung) */
  umwandlung: Cents;
  /** Was die Person im Monat aus dem Netto zahlt */
  nutzungsentgelt: Cents;
}

export const FAHRRAD_LOHNART = "fahrrad";
export const FAHRRAD_UMWANDLUNG = "fahrrad_umwandlung";
/** UStAE 15.24 Abs. 3 Satz 5 */
const UST_AB: Cents = 500_00;

const mitViertel = (ab: string) => ab >= "2019-01-01" && ab < "2031-01-01";

/** Wert der Nutzung im Monat vor dem Nutzungsentgelt */
export const fahrradWert = (r: Pick<LohnFahrrad, "preis" | "ab">): Cents => roundedListPrice(mitViertel(r.ab) ? Math.floor(r.preis / 4) : r.preis) / 100;

export function fahrradFehler(r: LohnFahrrad): string | null {
  const pruefungen: [boolean, string][] = [
    [Number.isSafeInteger(r.preis) && r.preis >= 100_00, "Der Preis des Fahrrads beträgt mindestens 100 €"],
    [r.bis === null || r.bis >= r.ab, "Die Überlassung des Fahrrads endet vor ihrem Beginn"],
    [
      !r.zusaetzlich || r.umwandlung === 0,
      "Ein Fahrrad gegen einen Teil des Lohns ist nicht zusätzlich zum Lohn überlassen (§ 8 Abs. 4 EStG); wähle eins von beidem",
    ],
  ];
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? null;
}

const imMonat = (raeder: readonly LohnFahrrad[] | undefined, monat: { erster: string; letzter: string }) =>
  (raeder ?? []).filter((r) => r.ab <= monat.letzter && (r.bis === null || r.bis >= monat.erster));

const umsatzVon = (r: LohnFahrrad) =>
  r.preis < UST_AB ? { basis: 0, steuer: 0 } : sachbezugUmsatz({ brutto: roundedListPrice(r.preis) / 100 }, r.nutzungsentgelt);

function posten(r: LohnFahrrad): Lohnposten[] {
  const wert = fahrradWert(r);
  const rest = Math.max(0, wert - r.nutzungsentgelt);
  const name = `Fahrrad ${r.bezeichnung}`.trim();
  const satz = mitViertel(r.ab) ? "1 % von einem Viertel der Preisempfehlung" : "1 % der Preisempfehlung";
  const abzug = r.nutzungsentgelt > 0 ? ` nach Nutzungsentgelt von ${formatEuro(Math.min(r.nutzungsentgelt, wert))}` : "";
  const kopf = { lohnart: FAHRRAD_LOHNART, umsatz: umsatzVon(r) };
  return [
    r.zusaetzlich
      ? { ...kopf, bezeichnung: `${name}, zusätzlich zum Lohn`, betrag: rest, steuer: "frei", sv: "frei", wirkung: "info" }
      : { ...kopf, bezeichnung: `${name} (${satz})${abzug}`, betrag: rest, steuer: "laufend", sv: "laufend", wirkung: "sachbezug" },
    ...(r.umwandlung > 0 ? [umwandlung(name, r.umwandlung)] : []),
    ...(r.nutzungsentgelt > 0 ? [nutzungsentgeltPosten(`Nutzungsentgelt ${name}`, r.nutzungsentgelt)] : []),
  ];
}

const umwandlung = (name: string, betrag: Cents): Lohnposten => ({
  lohnart: FAHRRAD_UMWANDLUNG,
  bezeichnung: `Gehaltsumwandlung ${name}`,
  betrag: -betrag,
  steuer: "laufend",
  sv: "laufend",
  wirkung: "geld",
});

/** Räder des Monats als Bezüge der Abrechnung */
export const fahrradPosten = (raeder: readonly LohnFahrrad[] | undefined, monat: { erster: string; letzter: string }): Lohnposten[] =>
  imMonat(raeder, monat).flatMap(posten);

/** Wiederkehrende Bezüge mit den Rädern: Der Barlohn sinkt um die Umwandlung, der Sachbezug kommt hinzu */
export function mitFahrraedern(
  regelmaessig: RegelmaessigeBezuege | undefined,
  raeder: readonly LohnFahrrad[] | undefined,
  monat: { erster: string; letzter: string },
): RegelmaessigeBezuege | undefined {
  const mehr = fahrradPosten(raeder, monat).reduce((s, p) => (p.sv === "laufend" ? s + p.betrag : s), 0);
  if (mehr === 0) return regelmaessig;
  const { monatlich, imJahr, steuerMonatlich } = regelmaessig ?? { monatlich: 0, imJahr: 0, steuerMonatlich: 0 };
  return { monatlich: monatlich + mehr, imJahr, steuerMonatlich: steuerMonatlich + mehr };
}
