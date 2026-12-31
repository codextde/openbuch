import type { FiktivesEntgelt, KurzarbeitErgebnis } from "../kurzarbeit/typen.ts";
import type { BasisPoints, Cents } from "../money.ts";
import type { SvVersicherung } from "./versicherung.ts";

/** Beitragsanteile von Beschäftigtem (`an`) und Arbeitgeber (`ag`) in Cent */
export interface Anteile {
  an: Cents;
  ag: Cents;
}

export const KEINE: Anteile = { an: 0, ag: 0 };

/** Merkmale für den Beitrag zur Pflegeversicherung */
export interface Pflegemerkmale {
  /** Beitragszuschlag für Kinderlose: ohne Elterneigenschaft und mindestens 23 Jahre alt (§ 55 Abs. 3 SGB XI) */
  kinderlosenzuschlag: boolean;
  /** Zahl der Kinder unter 25; ab dem zweiten mindert jedes den Anteil des Beschäftigten, höchstens vier Abschläge */
  kinderUnter25: number;
}

/**
 * Krankenversicherung des Beschäftigten: gesetzlich (Pflicht oder freiwillig, der Beitrag ist gleich) mit dem Zusatzbeitrag
 * der Kasse, oder privat mit den tatsächlichen Monatsbeiträgen für den Zuschuss des Arbeitgebers
 */
export type Krankenversicherung =
  | { art: "gesetzlich"; zusatzbeitrag: BasisPoints /** Freiwilliges Mitglied: zählt nur für die Märzklausel */; freiwillig?: boolean }
  | { art: "privat"; beitragKv: Cents; beitragPv: Cents };

/** Umlagesätze der Krankenkasse; `u1` ist null, wenn der Arbeitgeber nicht am U1-Verfahren teilnimmt (mehr als 30 Beschäftigte) */
export interface UmlageSaetze {
  u1: BasisPoints | null;
  u2: BasisPoints;
}

/**
 * Fälle, die Haben nicht rechnet. Sie brauchen Angaben über diesen Monat hinaus (andere Arbeitgeber,
 * Jahresentgelt, Beschäftigungsdauer) oder eigene Regeln, für die Haben keine belegten Beispielrechnungen hat.
 */
export interface NichtUnterstuetzteMerkmale {
  /** Weitere Beschäftigung bei einem anderen Arbeitgeber: Entgelte werden zusammengerechnet, auch im Übergangsbereich */
  mehrfachbeschaeftigung?: boolean;
  /** Kurzfristige Beschäftigung (§ 8 Abs. 1 Nr. 2 SGB IV), auch Saisonarbeit: keine Beiträge, aber eigene Umlageregeln */
  kurzfristig?: boolean;
  /** Minijob im Privathaushalt: andere Pauschalen, Haushaltsscheckverfahren */
  privathaushalt?: boolean;
}

/** Einmalig gezahltes Arbeitsentgelt, etwa Weihnachtsgeld, mit dem Stand des Jahres beim selben Arbeitgeber (§ 23a SGB IV) */
export interface Einmalzahlung {
  betrag: Cents;
  /** SV-Tage des Jahres bis zum Ende dieses Monats: So viel der Jahresgrenze steht zur Verfügung */
  svTage: number;
  /** Davon mit Beiträgen zur Kranken- und Pflegeversicherung, wenn es weniger sind, etwa nach Monaten als Werkstudent */
  svTageKv?: number;
  /** In den Monaten davor beitragspflichtiges Entgelt, laufend und einmalig, je Bemessungsgrenze */
  bisher: { kv: Cents; pv: Cents; rvAv: Cents };
  /** Von Januar bis März gezahlt, und der Beschäftigte war im Vorjahr schon hier: Die Märzklausel ist zu prüfen (Abs. 4) */
  maerz: boolean;
  /** Vorjahr, dem eine Zahlung nach der Märzklausel zufällt: Stand und Merkmale seines letzten Monats */
  vorjahr?: { svTage: number; beitragspflichtig: { kv: Cents; pv: Cents; rvAv: Cents }; zusatzbeitrag: BasisPoints; pflege: Pflegemerkmale };
  /** Von den vereinbarten Sonderzahlungen gedeckt; damit darf ein Minijob in diesem Monat über der Grenze liegen */
  vereinbart: boolean;
}

interface Gemeinsam extends NichtUnterstuetzteMerkmale {
  /** Laufendes Arbeitsentgelt des Monats in Cent */
  entgelt: Cents;
  /** Sozialversicherungstage im Monat; ein Teilmonat mindert die Grenzen anteilig. 30 oder ohne Angabe ist der volle Monat, 0 der Monat nach dem Austritt */
  svTage?: number;
  einmalzahlung?: Einmalzahlung;
}

/** Sozialversicherungspflichtig beschäftigt; zwischen Geringfügigkeitsgrenze und 2.000 € im Übergangsbereich (Midijob) */
export interface Beschaeftigt extends Gemeinsam {
  personengruppe: "beschaeftigt";
  kv: Krankenversicherung;
  pflege: Pflegemerkmale;
  /** Beschäftigungsort in Sachsen: anderer Anteil an der Pflegeversicherung (§ 58 Abs. 3 SGB XI) */
  sachsen: boolean;
  umlagen: UmlageSaetze;
  /**
   * Regelmäßiges Monatsentgelt der Beschäftigung mit den vertraglichen Sonderzahlungen; ohne Angabe das Entgelt des
   * Monats. Ob der Übergangsbereich gilt, hängt am regelmäßigen Entgelt („Arbeitsentgelte …, die regelmäßig 2 000 Euro im
   * Monat nicht übersteigen“, § 20 Abs. 2 SGB IV)
   */
  regelmaessigesEntgelt?: Cents;
  /** false: Übergangsbereich nicht anwenden, etwa wenn das Entgelt mehrerer Beschäftigungen zusammen darüber liegt */
  uebergangsbereich?: boolean;
  /** Weitere versicherungspflichtige Beschäftigungen, deren Entgelte mit diesem zusammenzählen (§ 20 Abs. 2a, § 22 Abs. 2 SGB IV) */
  mehrfach?: WeitereEntgelte;
  /** Fehlt, wenn alle Zweige wie üblich zählen */
  versicherung?: SvVersicherung;
  /** Kurzarbeit: 80 % des ausgefallenen Entgelts, daraus trägt der Arbeitgeber die Beiträge außer zur Arbeitslosenversicherung allein */
  fiktiv?: Cents;
  /** Teil des Entgelts, der bei Kurzarbeit Feiertagslohn in Höhe des Kurzarbeitergeldes ist; auch daraus trägt der Arbeitgeber die Beiträge allein */
  feiertagslohn?: Cents;
}

export interface WeitereEntgelte {
  /** Regelmäßiges Entgelt je Monat und das in diesem Monat */
  regelmaessig: readonly Cents[];
  imMonat: readonly Cents[];
  /** Eine davon dauert den ganzen Monat */
  ganzerMonat: boolean;
  /** Frei in der Arbeitslosenversicherung (§ 27 Abs. 2 Satz 1 SGB III) */
  ohneAv: boolean;
  /** In der Arbeitslosenversicherung zählen andere Entgelte zusammen */
  avAnders: boolean;
  /** In der Kranken- und Pflegeversicherung zählt keine davon mit, weil die Beschäftigung darin frei ist */
  kvAllein?: true;
}

/** Kurzfristige Beschäftigung (§ 8 Abs. 1 Nr. 2 SGB IV, Personengruppe 110): keine Beiträge, nur Umlagen */
export interface Kurzfristig extends Gemeinsam {
  personengruppe: "kurzfristig";
  /** Arbeitgeber nimmt am U1-Verfahren teil und die Beschäftigung dauert länger als vier Wochen */
  u1: boolean;
}

/** Unvorhersehbares Überschreiten der Geringfügigkeitsgrenze in einem Monat (§ 8 Abs. 1b SGB IV) */
export interface Ueberschreitung {
  /** Etwa „Vertretung wegen Krankheit“ */
  grund: string;
  /** Andere Monate mit Überschreitung in den elf Monaten davor */
  bisher: number;
}

/** Geringfügig entlohnte Beschäftigung im gewerblichen Bereich (Personengruppe 109) */
export interface Minijob extends Gemeinsam {
  personengruppe: "minijob";
  ueberschreitung?: Ueberschreitung;
  /** Voraussichtliches Entgelt im Kalenderjahr und die Monate mit Lohn; ohne Angabe gilt die Grenze für jeden Monat */
  jahr?: { prognose: Cents; monate: number };
  /** Gesetzlich krankenversichert (auch familienversichert): Pauschalbeitrag zur KV */
  gesetzlichKrankenversichert: boolean;
  /** Von der Rentenversicherungspflicht befreit (§ 6 Abs. 1b SGB VI): kein Anteil des Beschäftigten */
  rvBefreit: boolean;
  /** Einheitliche Pauschsteuer statt Lohnsteuer nach ELStAM */
  pauschsteuer: boolean;
  /** Arbeitgeber nimmt am U1-Verfahren teil */
  u1: boolean;
  /** Regelmäßiges Entgelt weiterer Minijobs, die mit diesem zusammen in der Grenze bleiben */
  weitere?: Cents;
  /** false: Die Mindestbemessung der Rentenversicherung ist ohnehin erreicht, etwa neben einer Hauptbeschäftigung */
  mindestbemessung?: boolean;
}

/**
 * Gesellschafter-Geschäftsführer ohne Sozialversicherungspflicht (mindestens 50 % des Kapitals oder echte
 * Sperrminorität). Keine Beiträge und keine Umlagen: U1 gilt für GmbH-Geschäftsführer nie, U2 und Insolvenzgeldumlage
 * nur für Beschäftigte im Sinne des § 7 Abs. 1 SGB IV.
 */
export interface GesellschafterGeschaeftsfuehrer extends Gemeinsam {
  personengruppe: "ggf";
}

export type SvEingabe = Beschaeftigt | Minijob | Kurzfristig | GesellschafterGeschaeftsfuehrer;

/** Womit eine Abrechnung gerechnet ist: Fassung der Jahreswerte und die Texte ihrer vorläufigen Werte */
export interface WerteStand {
  version: string;
  vorlaeufig: string[];
}

/** Beiträge eines Monats; Summen ohne die Unfallversicherung (Berufsgenossenschaft, jährlich nach Umlage) */
export interface SvBeitraege {
  personengruppe: SvEingabe["personengruppe"];
  /** Bemessungsgrundlagen in Cent; `arbeitnehmer` nur im Übergangsbereich (beitragspflichtige Einnahme für den AN-Anteil) */
  bemessung: { kvPv: Cents; rvAv: Cents; arbeitnehmer: Cents | null /** Nur, wenn die Pflegeversicherung eine andere Grenze hat */; pv?: Cents };
  /**
   * Was davon auf eine Einmalzahlung entfällt: der beitragspflichtige Teil und die Anteile des Beschäftigten, die die
   * Entgeltbescheinigung getrennt nennt (§ 1 Abs. 2 Nr. 3 EntgBV)
   */
  einmalig?: {
    kvPv: Cents;
    rvAv: Cents;
    kv: Cents;
    pv: Cents;
    rv: Cents;
    av: Cents;
    /** Jahr, dem sie nach der Märzklausel zufällt, und die Beiträge daraus: Sie gehören zur Kasse vom Dezember */
    vorjahr?: number;
    anteile?: Record<Zweig, Anteile> & { insolvenzgeld: Cents };
  };
  /** KV zum allgemeinen Satz; im Minijob die Pauschale */
  kv: Anteile;
  /**
   * Kassenindividueller Zusatzbeitrag, getrennt gerechnet und gerundet wie im Beitragsnachweis; so auch das
   * Beispiel 7 im TK-Beratungsblatt zum Übergangsbereich (03/2026)
   */
  kvZusatz: Anteile;
  pv: Anteile;
  rv: Anteile;
  av: Anteile;
  /** Nur bei Kurzarbeit: das fiktive Entgelt, schon in `bemessung` und den Anteilen enthalten, und die Leistung des Monats */
  fiktiv?: FiktivesEntgelt;
  kurzarbeit?: KurzarbeitErgebnis;
  /** Umlagen trägt der Arbeitgeber allein */
  umlagen: { u1: Cents; u2: Cents; insolvenzgeld: Cents };
  /** Pauschale Lohnsteuer im Minijob, trägt hier der Arbeitgeber */
  pauschsteuer: Cents;
  /** Zuschuss des Arbeitgebers zur privaten Kranken- und Pflegeversicherung; zahlt er mit dem Netto aus, nicht an eine Kasse */
  zuschuss?: {
    kv: Cents;
    pv: Cents;
    /** Zum Beitrag an ein Versorgungswerk (§ 172a SGB VI) */
    rv?: Cents;
    /** Der ganze Beitrag dorthin, so hoch wie an die Rentenversicherung */
    rvBeitrag?: Cents;
  };
  /** Minijob über der Grenze: Grund und Zahl der Monate, wie sie beim Rechnen galten */
  ueberschreitung?: Ueberschreitung;
  /** Fassung der Rechengrößen und was daran vorläufig ist; setzt `lohnabrechnung`, fehlt für Jahre, die feststanden */
  werte?: WerteStand;
  /** Abzug vom Lohn: Summe der Anteile des Beschäftigten */
  arbeitnehmer: Cents;
  /** Aufwand des Arbeitgebers über den Lohn hinaus: seine Anteile, Umlagen und Pauschsteuer */
  arbeitgeber: Cents;
}

export type SvErgebnis = ({ ok: true } & SvBeitraege) | { ok: false; grund: "nicht-hinterlegt" | "nicht-unterstuetzt" | "ungueltig"; meldung: string };

type Zweig = "kv" | "kvZusatz" | "pv" | "rv" | "av";

/** Summen aus den Einzelbeträgen */
export function mitSummen(b: Omit<SvBeitraege, "arbeitnehmer" | "arbeitgeber">): SvBeitraege {
  const zweige = [b.kv, b.kvZusatz, b.pv, b.rv, b.av];
  const arbeitnehmer = zweige.reduce((s, z) => s + z.an, 0);
  const arbeitgeber = zweige.reduce((s, z) => s + z.ag, 0) + b.umlagen.u1 + b.umlagen.u2 + b.umlagen.insolvenzgeld + b.pauschsteuer;
  return { ...b, arbeitnehmer, arbeitgeber };
}

/** Anteil der Einmalzahlung als Unterschied der Beiträge mit und ohne sie */
export function einmalanteil(mit: Pick<SvBeitraege, "bemessung" | Zweig>, ohne: Pick<SvBeitraege, "bemessung" | Zweig>): NonNullable<SvBeitraege["einmalig"]> {
  return {
    kvPv: mit.bemessung.kvPv - ohne.bemessung.kvPv,
    rvAv: mit.bemessung.rvAv - ohne.bemessung.rvAv,
    kv: mit.kv.an + mit.kvZusatz.an - ohne.kv.an - ohne.kvZusatz.an,
    pv: mit.pv.an - ohne.pv.an,
    rv: mit.rv.an - ohne.rv.an,
    av: mit.av.an - ohne.av.an,
  };
}
