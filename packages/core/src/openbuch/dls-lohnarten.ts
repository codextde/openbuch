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
import { NUTZUNGSENTGELT } from "./lohn-dienstwagen.ts";
import { FAHRRAD_LOHNART, FAHRRAD_UMWANDLUNG } from "./lohn-fahrrad.ts";
import { PFAENDUNG_LOHNART } from "./lohn-pfaendung.ts";
import { VERSORGUNGSWERK_ABZUG } from "./lohn-versicherung.ts";
import { VORSORGE_LOHNART, VORSORGE_UMWANDLUNG } from "./lohn-vorsorge.ts";
import { VWL_ABZUG, VWL_ZUSCHUSS } from "./lohn-vwl.ts";

/*
 * Lohnarten für die Digitale LohnSchnittstelle: Jede Lohnartennummer hat genau eine steuerliche Behandlung (Fragen und Antworten
 * 2027.1, Nr. 7). Wird dieselbe Lohnart verschieden behandelt, etwa ein Zuschlag über der Grenze des § 3b EStG, bekommt sie je
 * Behandlung eine eigene Nummer. Auch Steuern, Beiträge und Abzüge sind Lohnarten (Nr. 8). Beträge von Abzügen (NBA_Schl 2) sind
 * positiv: Lohnarten im Gesamtbrutto zuzüglich Bezüge abzüglich Abzüge ergeben den Auszahlungsbetrag.
 */

/** Steuerliche Behandlung einer Lohnart; bei pauschaler Steuer mit ihrem Satz in Basispunkten */
type Behandlung = "laufend" | "sonstig" | "frei" | "dba" | "ate" | "aktivrente" | "foerderung" | `pauschal${number}`;

const BEHANDLUNG_NAME = (b: Behandlung): string => {
  if (b === "laufend") return "laufend versteuert";
  if (b === "sonstig") return "als sonstiger Bezug versteuert";
  if (b === "dba" || b === "ate") return `freigestellt nach ${b.toUpperCase()}`;
  if (b === "aktivrente") return "steuerfrei als Aktivrente";
  if (b === "foerderung") return "mit Förderbetrag steuerfrei";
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
  [FAHRRAD_LOHNART]: "§ 3 Nr. 37 EStG",
  [VORSORGE_LOHNART]: "§ 3 Nr. 63 EStG",
};
const GRUND_PAUSCHAL: Record<string, string> = {
  betriebsveranstaltung: "§ 40 Abs. 2 S. 1 Nr. 2 EStG",
  erholungsbeihilfe: "§ 40 Abs. 2 S. 1 Nr. 3 EStG",
  sachgeschenk: "§ 37b Abs. 2 EStG",
  fahrtkosten: "§ 40 Abs. 2 S. 2 Nr. 1 b EStG",
  internet: "§ 40 Abs. 2 S. 1 Nr. 5 EStG",
  mahlzeiten: "§ 40 Abs. 2 S. 1 Nr. 1 EStG",
  verpflegung25: "§ 40 Abs. 2 S. 1 Nr. 4 EStG",
  [DIENSTWAGEN_LOHNART]: "§ 40 Abs. 2 S. 2 Nr. 1 a EStG",
};
const GRUND_SATZ: Record<number, string> = {
  [PAUSCHALSATZ.pauschal15]: "§ 40 Abs. 2 S. 2 Nr. 1 b EStG",
  [PAUSCHALSATZ.pauschal25]: "§ 40 Abs. 2 EStG",
  [PAUSCHALSATZ.pauschal30]: "§ 37b Abs. 2 EStG",
};
/** Pauschale Steuer auf den ganzen Lohn nach § 40a EStG */
const GRUND_40A: Record<number, string> = { 200: "§ 40a Abs. 2 EStG", 2000: "§ 40a Abs. 2a EStG", 2500: "§ 40a Abs. 1 EStG" };

/** Grund und Steuerschlüssel, wo sie an der Behandlung hängen; eine Freistellung steht unter Progressionsvorbehalt (§ 32b Abs. 1 Satz 1 Nr. 2 und 3 EStG) */
const NACH_BEHANDLUNG: Partial<Record<Behandlung, { grund: string; schluessel: string }>> = {
  dba: { grund: "Doppelbesteuerungsabkommen, § 39 Abs. 4 Nr. 5 EStG", schluessel: "7" },
  ate: { grund: "Auslandstätigkeitserlass, § 34c Abs. 5 EStG", schluessel: "7" },
  aktivrente: { grund: "§ 3 Nr. 21 EStG", schluessel: "1" },
  foerderung: { grund: "§ 100 Abs. 6 EStG", schluessel: "1" },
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
  jahr: number;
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
  [NUTZUNGSENTGELT]: "Dienstwagen, eigenes Nutzungsentgelt",
  [FAHRRAD_LOHNART]: "Fahrrad, geldwerter Vorteil",
  [FAHRRAD_UMWANDLUNG]: "Gehaltsumwandlung für ein Fahrrad",
  [VORSORGE_LOHNART]: "Betriebliche Altersversorgung, Beitrag",
  [VORSORGE_UMWANDLUNG]: "Gehaltsumwandlung in die betriebliche Altersversorgung",
  [VWL_ZUSCHUSS]: "Vermögenswirksame Leistungen, Anteil des Arbeitgebers",
  [VWL_ABZUG]: "Vermögenswirksame Leistungen, an das Institut gezahlt",
  [VERSORGUNGSWERK_ABZUG]: "Beitrag zum Versorgungswerk, vom Arbeitgeber gezahlt",
  [PFAENDUNG_LOHNART]: "Pfändung, Abtretung oder Insolvenz, an Gläubiger gezahlt",
};
const LAUFEND: ReadonlySet<string> = new Set([GRUNDLOHN, DIENSTWAGEN_LOHNART, FAHRRAD_LOHNART, FAHRRAD_UMWANDLUNG, VORSORGE_UMWANDLUNG, VWL_ZUSCHUSS]);
const ABZUEGE: ReadonlySet<string> = new Set([
  ...[VERRECHNUNG.vorschuss, PAUSCHSTEUER_SELBST, NUTZUNGSENTGELT, VWL_ABZUG, VERSORGUNGSWERK_ABZUG, PFAENDUNG_LOHNART],
]);

/** Satz der pauschalen Steuer auf den ganzen Lohn */
const satz40a = (s: LohnStammdaten): BasisPoints => (s.pauschal ?? 2) * 100;

/** Trennt ab, was an einem Bestandteil anders steuerfrei ist als der Rest: Aktivrente und Beiträge mit Förderbetrag */
function getrennt(b: Bestandteil): Bestandteil[] {
  const { aktivrente, vorsorge, ...rest } = b;
  const frei = aktivrente ?? Math.min(vorsorge?.gefoerdert ?? 0, b.betrag);
  if (frei === 0) return [b];
  const anders: Bestandteil = { ...rest, betrag: frei, steuerpflichtig: false, ...(aktivrente ? { aktivrente } : { vorsorge: vorsorge! }) };
  return [{ ...rest, betrag: b.betrag - frei }, anders];
}

function behandlungVon(b: Bestandteil, s: LohnStammdaten): Behandlung {
  if (b.aktivrente) return "aktivrente";
  if (b.vorsorge?.gefoerdert) return "foerderung";
  if (b.pauschalBesteuert) return `pauschal${satz40a(s)}`;
  if (b.pauschal) return `pauschal${b.pauschal.satz}`;
  if (b.freistellung) return b.freistellung === "16b" ? "ate" : "dba";
  if (!b.steuerpflichtig) return "frei";
  return b.laufend ? "laufend" : "sonstig";
}

const uebliche = (key: string, basis: LohnartBasis | null): Behandlung => {
  if (basis === null) return LAUFEND.has(key) ? "laufend" : "frei";
  const { steuer } = LOHNART_BASEN[basis];
  if (steuer === "einmalig") return "sonstig";
  return steuer === "laufend" || steuer === "frei" ? steuer : `pauschal${PAUSCHALSATZ[steuer]}`;
};

export const MEHRJAEHRIG: ReadonlySet<string | undefined> = new Set(["abfindung", "jubilaeum"]);
/** Mindert den offenen Vorschuss, nicht die Auszahlung */
const OHNE_AUSZAHLUNG = "rueckzahlung";

/** Zeile der Lohnsteuerbescheinigung für Bezüge, die nicht nach den ELStAM versteuert sind; 16 c für die Aktivrente gibt es ab 2027 */
function zeileOhneSteuer(b: Bestandteil, key: string, jahr: number): string | undefined {
  if (b.aktivrente) return jahr >= 2027 ? "16c" : undefined;
  if (b.freistellung) return b.freistellung;
  if (key === DIENSTWAGEN_LOHNART) return "18";
  const zeile = istLohnartKey(key) ? (LOHNARTEN[key] as Lohnart).zeile : undefined;
  return zeile && String(zeile);
}

/** Lohnart und Betrag eines Bestandteils der Abrechnung */
function ausBestandteil(b: Bestandteil, { stammdaten: s, jahr }: DlsLohnzeilen, eigene: ReadonlyMap<string, EigeneLohnart>): DlsLohnartBetrag {
  const key = b.lohnart ?? (b.sachbezug ? DIENSTWAGEN_LOHNART : GRUNDLOHN);
  const fest: Lohnart | null = istLohnartKey(key) ? LOHNARTEN[key] : null;
  const eigen = fest ? undefined : eigene.get(key);
  const name = fest?.name ?? eigen?.name ?? KERN_NAMEN[key] ?? b.bezeichnung;
  const behandlung = behandlungVon(b, s);
  const standard = behandlung === uebliche(key, fest?.basis ?? eigen?.basis ?? null);
  const pauschal = behandlung.startsWith("pauschal") ? Number(behandlung.slice(8)) : null;
  const netto = b.wirkung === "netto";
  const abzug = netto && (fest?.abzug === true || eigen?.basis === "abzug" || ABZUEGE.has(key));
  const besonders = NACH_BEHANDLUNG[behandlung];
  const grund = besonders
    ? besonders.grund
    : pauschal === null
      ? behandlung === "frei"
        ? (GRUND[key] ?? eigen?.grundlage ?? "")
        : ""
      : b.pauschalBesteuert
        ? (GRUND_40A[pauschal] ?? "")
        : (GRUND_PAUSCHAL[key] ?? (eigen?.grundlage || (GRUND_SATZ[pauschal] ?? "")));
  const zeile = b.steuerpflichtig ? (MEHRJAEHRIG.has(key) ? "3, 10" : "3") : zeileOhneSteuer(b, key, jahr);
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
    schluessel: besonders ? besonders.schluessel : pauschal !== null ? "4" : b.steuerpflichtig ? steuerpflichtig : fest?.zeile === 15 ? "7" : frei,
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
  const { zuschuss: gesamt, sachbezug, vorsorge } = nachDemNetto(a);
  const werk = sv.zuschuss?.rv ?? 0;
  const zuschuss = gesamt - werk;
  const { p25, p30, vereinfacht } = pauschaleSteuern(a.bestandteile);
  const allesPauschal = pauschalBesteuert(s);
  const zeile = (nummer: string) => (allesPauschal ? {} : { zeile: nummer });
  const beitrag = (nummer: string, name: string, betrag: Cents, z: string) =>
    [
      lohnart(allesPauschal ? `${nummer}-pauschal` : nummer, `${name}${allesPauschal ? ", Lohn pauschal versteuert" : ""}`, { nba: 2, ...zeile(z) }),
      betrag,
    ] as const;
  const kirche = s.konfession ? KIRCHE[s.konfession] : "0";
  const privat = sv.zuschuss && sv.zuschuss.kv + sv.zuschuss.pv === zuschuss ? sv.zuschuss : { kv: zuschuss, pv: 0 };
  const alle: (readonly [DlsLohnart, Cents, string?])[] = [
    [lohnart("lohnsteuer", "Lohnsteuer", { nba: 2, kennzahl: "42", zeile: "4" }), a.lohnsteuer],
    [lohnart("soli", "Solidaritätszuschlag", { nba: 2, kennzahl: "49", zeile: "5" }), a.soli],
    [lohnart(`kirchensteuer-${s.konfession ?? "ohne"}`, "Kirchensteuer", { nba: 2, kennzahl: kirche, zeile: "6" }), a.kirchensteuer],
    beitrag("kv_an", "Krankenversicherung, Anteil Arbeitnehmer", sv.kv.an + sv.kvZusatz.an, "25"),
    beitrag("pv_an", "Pflegeversicherung, Anteil Arbeitnehmer", sv.pv.an, "26"),
    beitrag("rv_an", "Rentenversicherung, Anteil Arbeitnehmer", sv.rv.an, "23a"),
    beitrag("av_an", "Arbeitslosenversicherung, Anteil Arbeitnehmer", sv.av.an, "27"),
    [lohnart("zuschuss_pkv", "Zuschuss zur privaten Krankenversicherung", { nba: 1, zeile: "24b", grund: "§ 3 Nr. 62 EStG" }), privat.kv, "1"],
    [lohnart("zuschuss_ppv", "Zuschuss zur privaten Pflegeversicherung", { nba: 1, zeile: "24c", grund: "§ 3 Nr. 62 EStG" }), privat.pv, "1"],
    [lohnart("zuschuss_versorgungswerk", "Zuschuss zum Versorgungswerk", { nba: 1, zeile: "22b", grund: "§ 3 Nr. 62 EStG" }), werk, "1"],
    [lohnart("sachbezug_abzug", "Sachbezüge, nicht ausgezahlt", { nba: 2 }), sachbezug],
    [lohnart("vorsorge_abzug", "Betriebliche Altersversorgung, an den Anbieter gezahlt", { nba: 2 }), vorsorge],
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
  const einzeln = [...a.bestandteile.flatMap(getrennt).map((b) => ausBestandteil(b, a, eigene)), ...ausAbrechnung(a)].filter((z) => z.betrag !== 0);
  return einzeln.reduce((alle, z) => {
    const davor = alle.get(z.art.nummer);
    return alle.set(z.art.nummer, davor ? { ...davor, betrag: davor.betrag + z.betrag, stunden: null } : z);
  }, new Map<string, DlsLohnartBetrag>());
}

/** Unterschied einer Lohnart; ändern sich Menge und Satz, sind es zwei Buchungen (Fragen und Antworten 2027.1, Nr. 18) */
export function lohnartUnterschied(alt: DlsLohnartBetrag | undefined, neu: DlsLohnartBetrag | undefined): DlsWerte[] {
  const z = (menge: number, satz: Cents, betrag: Cents): DlsWerte => ({
    Z_Einheit: "Stunden",
    Z_Menge: menge / 100,
    Z_Basis: satz / 100,
    Z_Prozent: 100,
    Betrag: betrag / 100,
  });
  const unterschied = (neu?.betrag ?? 0) - (alt?.betrag ?? 0);
  const s = (x: DlsLohnartBetrag | undefined) => x?.stunden ?? (x ? null : { menge: 0, satz: 0 });
  const [a, n] = [s(alt), s(neu)];
  if (!a || !n || a.menge + n.menge === 0) return unterschied === 0 ? [] : [{ Betrag: unterschied / 100 }];
  const jeSatz = Math.round((a.menge * (n.satz - a.satz)) / 100);
  const satz = n.satz || a.satz;
  const teile = [
    ...(alt && neu && n.satz !== a.satz ? [z(a.menge, n.satz - a.satz, jeSatz)] : []),
    ...(n.menge === a.menge ? [] : [z(n.menge - a.menge, satz, unterschied - (alt && neu ? jeSatz : 0))]),
  ];
  return teile.filter((t) => t["Betrag"] !== 0);
}
