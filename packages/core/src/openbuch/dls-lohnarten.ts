import { istStundenlohn, istLohnartKey, LOHNART_BASEN, LOHNARTEN, type Lohnart, type LohnartBasis, PAUSCHALSATZ, VERRECHNUNG } from "../lohnarten.ts";
import { DIENSTWAGEN_LOHNART } from "../lohnabrechnung/dienstwagen-bezug.ts";
import { JAHRESAUSGLEICH } from "../lohnabrechnung/jahresausgleich.ts";
import { pauschalBesteuert } from "../lohnabrechnung/pauschal.ts";
import { nachDemNetto, pauschaleSteuern } from "../lohnabrechnung/posten.ts";
import { PAUSCHSTEUER_SELBST } from "../lohnabrechnung/sonderfaelle.ts";
import type { Bestandteil, Konfession, LohnStammdaten } from "../lohnabrechnung/typen.ts";
import type { BasisPoints, Cents } from "../money.ts";
import type { SvBeitraege } from "../sozialversicherung/index.ts";
import type { DlsWerte } from "./dls-format.ts";

/*
 * Lohnarten für die Digitale LohnSchnittstelle: Jede Lohnartennummer hat genau eine steuerliche Behandlung (Fragen und Antworten
 * 2027.1, Nr. 7). Wird dieselbe Lohnart verschieden behandelt, etwa ein Zuschlag über der Grenze des § 3b EStG, bekommt sie je
 * Behandlung eine eigene Nummer. Auch Steuern, Beiträge und Abzüge sind Lohnarten (Nr. 8). Beträge von Abzügen (NBA_Schl 2) sind
 * positiv: Lohnarten im Gesamtbrutto zuzüglich Bezüge abzüglich Abzüge ergeben den Auszahlungsbetrag.
 */

/** Steuerliche Behandlung einer Lohnart; bei pauschaler Steuer mit ihrem Satz in Basispunkten */
type Behandlung = "laufend" | "sonstig" | "frei" | "dba" | "ate" | `pauschal${number}`;

const BEHANDLUNG_NAME = (b: Behandlung): string => {
  if (b === "laufend") return "laufend versteuert";
  if (b === "sonstig") return "als sonstiger Bezug versteuert";
  if (b === "dba" || b === "ate") return `freigestellt nach ${b.toUpperCase()}`;
  return b === "frei" ? "steuerfrei" : `pauschal mit ${Number(b.slice(8)) / 100} % versteuert`;
};

/** Rechtsgrundlage je Lohnart, wenn sie steuerfrei oder pauschal besteuert ist (Feld pausch_stfr_Grund) */
const GRUND: Record<string, string> = {
  nachtzuschlag: "§ 3b Abs. 1 Nr. 1 EStG",
  nachtzuschlag40: "§ 3b Abs. 3 Nr. 1 EStG",
  sonntagszuschlag: "§ 3b Abs. 1 Nr. 2 EStG",
  feiertagszuschlag: "§ 3b Abs. 1 Nr. 3 EStG",
  festtagszuschlag: "§ 3b Abs. 1 Nr. 4 EStG",
  sachbezug50: "§ 8 Abs. 2 S. 11 EStG",
  geschenk60: "R 19.6 Abs. 1 LStR",
  betriebsveranstaltung: "§ 19 Abs. 1 S. 1 Nr. 1a EStG",
  mutterschaftszuschuss: "§ 3 Nr. 1 d EStG",
  kurzarbeitergeld: "§ 3 Nr. 2 a EStG",
  krankengeld_kug: "§ 3 Nr. 1 a EStG",
  jobticket: "§ 3 Nr. 15 EStG",
  jobticket_firma: "§ 3 Nr. 15 EStG",
  kindergarten: "§ 3 Nr. 33 EStG",
  verpflegung: "§ 3 Nr. 16 EStG",
  kilometergeld: "§ 3 Nr. 16 EStG",
  doppelter_haushalt: "§ 3 Nr. 16 EStG",
  auslagen: "§ 3 Nr. 50 EStG",
};
const GRUND_PAUSCHAL: Record<string, string> = {
  betriebsveranstaltung: "§ 40 Abs. 2 S. 1 Nr. 2 EStG",
  erholungsbeihilfe: "§ 40 Abs. 2 S. 1 Nr. 3 EStG",
  sachgeschenk: "§ 37b Abs. 2 EStG",
  fahrtkosten: "§ 40 Abs. 2 S. 2 Nr. 1 b EStG",
  internet: "§ 40 Abs. 2 S. 1 Nr. 5 EStG",
  mahlzeiten: "§ 40 Abs. 2 S. 1 Nr. 1 EStG",
  verpflegung25: "§ 40 Abs. 2 S. 1 Nr. 4 EStG",
};
const GRUND_SATZ: Record<number, string> = {
  [PAUSCHALSATZ.pauschal15]: "§ 40 Abs. 2 S. 2 Nr. 1 b EStG",
  [PAUSCHALSATZ.pauschal25]: "§ 40 Abs. 2 EStG",
  [PAUSCHALSATZ.pauschal30]: "§ 37b Abs. 2 EStG",
};
/** Pauschale Steuer auf den ganzen Lohn nach § 40a EStG */
const GRUND_40A: Record<number, string> = { 200: "§ 40a Abs. 2 EStG", 2000: "§ 40a Abs. 2a EStG", 2500: "§ 40a Abs. 1 EStG" };

/** Grund und Steuerschlüssel bei Freistellung; sie steht unter Progressionsvorbehalt (§ 32b Abs. 1 Satz 1 Nr. 2 und 3 EStG) */
const FREISTELLUNG: Partial<Record<Behandlung, { grund: string; schluessel: string }>> = {
  dba: { grund: "Doppelbesteuerungsabkommen, § 39 Abs. 4 Nr. 5 EStG", schluessel: "7" },
  ate: { grund: "Auslandstätigkeitserlass, § 34c Abs. 5 EStG", schluessel: "7" },
};

/** Eigene Lohnart aus den Einstellungen */
export interface EigeneLohnart {
  name: string;
  basis: LohnartBasis;
  grundlage: string;
}

export interface DlsLohnart {
  nummer: string;
  werte: DlsWerte;
}
export interface DlsLohnartBetrag {
  art: DlsLohnart;
  schluessel: string;
  betrag: Cents;
  satz: BasisPoints | null;
  /** Hundertstelstunden mal Satz; null, wenn der Betrag nicht so entsteht */
  stunden: { menge: number; satz: Cents } | null;
}

export interface DlsLohnzeilen {
  stammdaten: LohnStammdaten;
  bestandteile: readonly Bestandteil[];
  sv: SvBeitraege;
  netto: Cents;
  auszahlung: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  pauschsteuer: Cents;
}

type Angaben = {
  nba: 0 | 1 | 2;
  kennzahl?: string;
  zeile?: string;
  brutto?: boolean;
  steuerbrutto?: boolean;
  grund?: string;
  abgewaelzt?: boolean;
  grundlohn?: boolean;
  entlassung?: boolean;
};

const jaNein = (wert: boolean | undefined) => (wert ? "ja" : "nein");

const lohnart = (nummer: string, name: string, a: Angaben): DlsLohnart => ({
  nummer,
  werte: {
    LA_Nr: nummer,
    LA_Bez: name,
    NBA_Schl: String(a.nba),
    KZ_LSt_Anm: a.kennzahl ?? "0",
    Nr_e_LSt_Besch: a.zeile ?? "0",
    Ges_Brutto: jaNein(a.brutto),
    St_Brutto: jaNein(a.steuerbrutto),
    Vers_bez: "nein",
    Abwaelz_PLSt: jaNein(a.abgewaelzt),
    Nettozu: "nein",
    GL_3b: jaNein(a.grundlohn),
    GLZ_3b: "nein",
    Entsch_Verl_AP: jaNein(a.entlassung),
    pausch_stfr_Grund: a.grund ?? "",
  },
});

const GRUNDLOHN = "grundlohn";
/** Zeilen, die der Rechenkern selbst bildet */
const KERN_NAMEN: Record<string, string> = {
  [GRUNDLOHN]: "Gehalt oder Festlohn",
  [DIENSTWAGEN_LOHNART]: "Dienstwagen, geldwerter Vorteil",
  [VERRECHNUNG.vorschuss]: "Verrechnung Vorschuss",
  [VERRECHNUNG.ueberzahlung]: "Vorschuss aus Überzahlung",
  [VERRECHNUNG.korrektur]: "Verrechnung aus korrigierten Monaten, mit Vorzeichen",
  [JAHRESAUSGLEICH]: "Lohnsteuer-Jahresausgleich, Erstattung",
  [PAUSCHSTEUER_SELBST]: "Pauschale Lohnsteuer, selbst getragen",
};

/** Satz der pauschalen Steuer auf den ganzen Lohn */
const satz40a = (s: LohnStammdaten): BasisPoints => (s.pauschal ?? 2) * 100;

function behandlungVon(b: Bestandteil, s: LohnStammdaten): Behandlung {
  if (b.pauschalBesteuert) return `pauschal${satz40a(s)}`;
  if (b.pauschal) return `pauschal${b.pauschal.satz}`;
  if (b.freistellung) return b.freistellung === "16b" ? "ate" : "dba";
  if (!b.steuerpflichtig) return "frei";
  return b.laufend ? "laufend" : "sonstig";
}

const uebliche = (key: string, basis: LohnartBasis | null): Behandlung => {
  if (basis === null) return key === GRUNDLOHN || key === DIENSTWAGEN_LOHNART ? "laufend" : "frei";
  const { steuer } = LOHNART_BASEN[basis];
  if (steuer === "einmalig") return "sonstig";
  return steuer === "laufend" || steuer === "frei" ? steuer : `pauschal${PAUSCHALSATZ[steuer]}`;
};

export const MEHRJAEHRIG: ReadonlySet<string | undefined> = new Set(["abfindung", "jubilaeum"]);
/** Mindert den offenen Vorschuss, nicht die Auszahlung */
const OHNE_AUSZAHLUNG = "rueckzahlung";

/** Lohnart und Betrag eines Bestandteils der Abrechnung */
function ausBestandteil(b: Bestandteil, s: LohnStammdaten, eigene: ReadonlyMap<string, EigeneLohnart>): DlsLohnartBetrag {
  const key = b.lohnart ?? (b.sachbezug ? DIENSTWAGEN_LOHNART : GRUNDLOHN);
  const fest: Lohnart | null = istLohnartKey(key) ? LOHNARTEN[key] : null;
  const eigen = fest ? undefined : eigene.get(key);
  const name = fest?.name ?? eigen?.name ?? KERN_NAMEN[key] ?? b.bezeichnung;
  const behandlung = behandlungVon(b, s);
  const standard = behandlung === uebliche(key, fest?.basis ?? eigen?.basis ?? null);
  const pauschal = behandlung.startsWith("pauschal") ? Number(behandlung.slice(8)) : null;
  const netto = b.wirkung === "netto";
  const abzug = netto && (fest?.abzug === true || eigen?.basis === "abzug" || key === VERRECHNUNG.vorschuss || key === PAUSCHSTEUER_SELBST);
  const freigestellt = FREISTELLUNG[behandlung];
  const grund = freigestellt
    ? freigestellt.grund
    : pauschal === null
      ? behandlung === "frei"
        ? (GRUND[key] ?? eigen?.grundlage ?? "")
        : ""
      : b.pauschalBesteuert
        ? (GRUND_40A[pauschal] ?? "")
        : (GRUND_PAUSCHAL[key] ?? (eigen?.grundlage || (GRUND_SATZ[pauschal] ?? "")));
  const zeile = b.steuerpflichtig ? (MEHRJAEHRIG.has(key) ? "3, 10" : "3") : (b.freistellung ?? (fest?.zeile && String(fest.zeile)));
  const frei = grund ? "1" : "0";
  const steuerpflichtig = MEHRJAEHRIG.has(key) ? "5" : behandlung === "laufend" ? "2" : "3";
  return {
    art: lohnart(standard ? key : `${key}-${behandlung}`, standard ? name : `${name}, ${BEHANDLUNG_NAME(behandlung)}`, {
      nba: !netto || key === OHNE_AUSZAHLUNG ? 0 : abzug ? 2 : 1,
      ...(zeile ? { zeile } : {}),
      brutto: b.gesamtbrutto,
      steuerbrutto: b.steuerpflichtig,
      grund,
      abgewaelzt: key === PAUSCHSTEUER_SELBST,
      grundlohn: key === GRUNDLOHN || istStundenlohn(key),
      entlassung: key === "abfindung",
    }),
    schluessel: freigestellt ? freigestellt.schluessel : pauschal !== null ? "4" : b.steuerpflichtig ? steuerpflichtig : fest?.zeile === 15 ? "7" : frei,
    betrag: abzug ? -b.betrag : b.betrag,
    satz: pauschal,
    stunden:
      b.menge !== undefined && b.satz !== undefined && Math.round((b.menge * b.satz) / 100) === Math.abs(b.betrag)
        ? { menge: b.betrag < 0 ? -b.menge : b.menge, satz: b.satz }
        : null,
  };
}

const KIRCHE: Record<Konfession, string> = { ev: "61", lt: "61", rf: "61", rk: "62", ak: "63" };

/** Steuern, Beiträge und der Abzug der Sachbezüge: Lohnarten, die sich aus der Abrechnung im Ganzen ergeben */
function ausAbrechnung(a: DlsLohnzeilen): DlsLohnartBetrag[] {
  const { stammdaten: s, sv } = a;
  const { zuschuss, sachbezug } = nachDemNetto(a);
  const { p25, p30, vereinfacht } = pauschaleSteuern(a.bestandteile);
  const allesPauschal = pauschalBesteuert(s);
  const zeile = (nummer: string) => (allesPauschal ? {} : { zeile: nummer });
  const beitrag = (nummer: string, name: string, betrag: Cents, z: string) =>
    [
      lohnart(allesPauschal ? `${nummer}-pauschal` : nummer, `${name}${allesPauschal ? ", Lohn pauschal versteuert" : ""}`, { nba: 2, ...zeile(z) }),
      betrag,
    ] as const;
  const kirche = s.konfession ? KIRCHE[s.konfession] : "0";
  const getrennt = sv.zuschuss && sv.zuschuss.kv + sv.zuschuss.pv === zuschuss ? sv.zuschuss : { kv: zuschuss, pv: 0 };
  const alle: (readonly [DlsLohnart, Cents, string?])[] = [
    [lohnart("lohnsteuer", "Lohnsteuer", { nba: 2, kennzahl: "42", zeile: "4" }), a.lohnsteuer],
    [lohnart("soli", "Solidaritätszuschlag", { nba: 2, kennzahl: "49", zeile: "5" }), a.soli],
    [lohnart(`kirchensteuer-${s.konfession ?? "ohne"}`, "Kirchensteuer", { nba: 2, kennzahl: kirche, zeile: "6" }), a.kirchensteuer],
    beitrag("kv_an", "Krankenversicherung, Anteil Arbeitnehmer", sv.kv.an + sv.kvZusatz.an, "25"),
    beitrag("pv_an", "Pflegeversicherung, Anteil Arbeitnehmer", sv.pv.an, "26"),
    beitrag("rv_an", "Rentenversicherung, Anteil Arbeitnehmer", sv.rv.an, "23a"),
    beitrag("av_an", "Arbeitslosenversicherung, Anteil Arbeitnehmer", sv.av.an, "27"),
    [lohnart("zuschuss_pkv", "Zuschuss zur privaten Krankenversicherung", { nba: 1, zeile: "24b", grund: "§ 3 Nr. 62 EStG" }), getrennt.kv, "1"],
    [lohnart("zuschuss_ppv", "Zuschuss zur privaten Pflegeversicherung", { nba: 1, zeile: "24c", grund: "§ 3 Nr. 62 EStG" }), getrennt.pv, "1"],
    [lohnart("sachbezug_abzug", "Sachbezüge, nicht ausgezahlt", { nba: 2 }), sachbezug],
    [lohnart("pauschsteuer_minijob", "Einheitliche Pauschsteuer an die Minijob-Zentrale", { nba: 0, grund: "§ 40a Abs. 2 EStG" }), a.pauschsteuer],
    [lohnart("pauschale_lohnsteuer", "Pauschale Lohnsteuer des Arbeitgebers (§§ 40, 40a EStG)", { nba: 0, kennzahl: "41" }), p25.lohnsteuer],
    [lohnart("pauschale_lohnsteuer_37b", "Pauschale Lohnsteuer des Arbeitgebers (§ 37b EStG)", { nba: 0, kennzahl: "44" }), p30.lohnsteuer],
    [lohnart("pauschaler_soli", "Solidaritätszuschlag auf pauschale Lohnsteuer", { nba: 0, kennzahl: "49" }), p25.soli + p30.soli],
    vereinfacht > 0
      ? [lohnart("pauschale_kirchensteuer-vereinfacht", "Kirchensteuer auf pauschale Lohnsteuer, vereinfacht", { nba: 0, kennzahl: "47" }), vereinfacht]
      : [
          lohnart(`pauschale_kirchensteuer-${s.konfession ?? "ohne"}`, "Kirchensteuer auf pauschale Lohnsteuer", { nba: 0, kennzahl: kirche }),
          p25.kirchensteuer + p30.kirchensteuer,
        ],
  ];
  return alle.map(([art, betrag, schluessel]) => ({ art, betrag, schluessel: schluessel ?? "0", satz: null, stunden: null }));
}

/** Alle Lohnarten einer Abrechnung, je Nummer eine Zeile ohne Nullbeträge */
export function dlsLohnarten(a: DlsLohnzeilen, eigene: ReadonlyMap<string, EigeneLohnart>): Map<string, DlsLohnartBetrag> {
  const einzeln = [...a.bestandteile.map((b) => ausBestandteil(b, a.stammdaten, eigene)), ...ausAbrechnung(a)].filter((z) => z.betrag !== 0);
  return einzeln.reduce((alle, z) => {
    const davor = alle.get(z.art.nummer);
    return alle.set(z.art.nummer, davor ? { ...davor, betrag: davor.betrag + z.betrag, stunden: null } : z);
  }, new Map<string, DlsLohnartBetrag>());
}
