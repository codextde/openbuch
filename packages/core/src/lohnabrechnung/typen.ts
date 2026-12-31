import type { Fehlzeit } from "./fehlzeiten.ts";
import type { AusgleichMonat } from "./jahresausgleich.ts";
import type { Lohnposten, PostenWirkung } from "../lohnarten.ts";
import type { KurzarbeitMonat } from "../kurzarbeit/betrag.ts";
import type { BasisPoints, Cents } from "../money.ts";
import type { DienstwagenFahrten, DienstwagenZusatz, SachbezugUmsatz } from "../openbuch/lohn-dienstwagen.ts";
import type { LohnFahrrad } from "../openbuch/lohn-fahrrad.ts";
import type { LohnPfaendung } from "../openbuch/lohn-pfaendung.ts";
import type { VorsorgeAnteil, VorsorgeVertrag } from "../openbuch/lohn-vorsorge.ts";
import type { Versicherung } from "../openbuch/lohn-versicherung.ts";
import type { VwlVertrag } from "../openbuch/lohn-vwl.ts";
import type { CarDrive } from "../private-use.ts";
import type { SvBeitraege, Ueberschreitung } from "../sozialversicherung/index.ts";
import type { Bundesland } from "../steuernummer.ts";
import type { Kurzfristig, KurzfristigeZeit, KurzfristigMonat } from "./kurzfristig.ts";
import type { Mehrfach } from "./mehrfach.ts";
import type { LohnAusland } from "./ausland.ts";

/**
 * Beschäftigungsarten, die Haben abrechnet, in Stufen nach Risiko (docs/lohn.md):
 * A) Gesellschafter-Geschäftsführer ohne Sozialversicherungspflicht, nur Lohnsteuer;
 * B) Minijob im gewerblichen Bereich mit Pauschsteuer;
 * C) sozialversicherungspflichtig Beschäftigte mit laufendem Monatsgehalt, bis ein echter Fall gegen ein Lohnprogramm
 *    gegengerechnet ist nur als „Entwurf, gegenprüfen“.
 */
export const BESCHAEFTIGUNGSARTEN = {
  ggf: "Gesellschafter-Geschäftsführer ohne SV-Pflicht",
  minijob: "Minijob (geringfügig entlohnt)",
  beschaeftigt: "Sozialversicherungspflichtig beschäftigt",
} as const;

export type Beschaeftigungsart = keyof typeof BESCHAEFTIGUNGSARTEN;

/**
 * Kirchensteuermerkmale, die Haben rechnet, mit den Abkürzungen der ELStAM. Andere Religionsgemeinschaften erhebt nicht
 * jedes Land über die Lohnsteuer oder zu anderen Sätzen; sie rechnet Haben nicht.
 */
export const KONFESSIONEN = {
  ev: "evangelisch",
  rk: "römisch-katholisch",
  lt: "evangelisch-lutherisch",
  rf: "evangelisch-reformiert",
  ak: "altkatholisch",
} as const;

export type Konfession = keyof typeof KONFESSIONEN;

/** Krankenversicherung: gesetzlich mit dem Zusatzbeitrag der Kasse, oder privat mit dem Monatsbeitrag zur Basisabsicherung */
export type LohnKrankenversicherung =
  | {
      art: "gesetzlich";
      zusatzbeitrag: BasisPoints;
      /** Freiwilliges Mitglied über der Jahresarbeitsentgeltgrenze, der Arbeitgeber führt den Beitrag ab (Beitragsgruppe 9) */
      freiwillig?: boolean;
    }
  | {
      art: "privat";
      /** Beiträge zur privaten Basiskranken- und Pflege-Pflichtversicherung im Monat (PKPV im PAP) */
      basisbeitrag: Cents;
      /** Zuschuss des Arbeitgebers dazu im Monat; bei Beschäftigten gerechnet statt eingetragen */
      arbeitgeberzuschuss: Cents;
      /** Tatsächliche Monatsbeiträge mit allen Tarifen und Angehörigen: Grenze des Zuschusses bei Beschäftigten */
      beitragKv?: Cents;
      beitragPv?: Cents;
    };

/** Dienstwagen, den der Arbeitgeber auch für private Fahrten überlässt; bewertet nach der Listenpreismethode (dienstwagen.ts) */
export interface LohnDienstwagen {
  /** Inländischer Bruttolistenpreis bei Erstzulassung mit Sonderausstattung und Umsatzsteuer, in Cent; gerechnet wird abgerundet auf volle 100 € */
  listenpreis: Cents;
  /** Elektro- und Hybridfahrzeuge brauchen die Angaben in `zusatz` */
  antrieb: CarDrive;
  /** Entfernung zwischen Wohnung und erster Tätigkeitsstätte in vollen Kilometern, abgerundet; 0 auch ohne erste Tätigkeitsstätte oder bei belegtem Nutzungsverbot */
  entfernungKm: number;
  /** Überlassen ab und bis, JJJJ-MM-TT; `bis` null ohne Ende. Angefangene Monate zählen voll */
  ab: string;
  bis: string | null;
  zusatz?: DienstwagenZusatz | undefined;
}

/** Was die Abrechnung aus den Stammdaten eines Mitarbeiters braucht */
export interface LohnStammdaten {
  art: Beschaeftigungsart;
  /** Vereinbartes Monatsgehalt in Cent: der regelmäßige Barlohn der Beschäftigung ohne Sachbezug, beim Stundenlohn der Lohn eines üblichen Monats */
  monatsgehalt: Cents;
  /** Lohn je Stunde; dann zählen im Monat die eingetragenen Stunden statt des Monatsgehalts */
  stundenlohn?: Cents;
  /** Dienstwagen, auch für private Fahrten (#2293); fehlt in Stammdaten aus der Zeit davor und heißt dann wie null: keiner */
  dienstwagen?: LohnDienstwagen | null;
  /** Betriebliche Fahrräder zur privaten Nutzung */
  fahrraeder?: readonly LohnFahrrad[];
  /** Verträge zur betrieblichen Altersversorgung und zu vermögenswirksamen Leistungen */
  vorsorge?: readonly VorsorgeVertrag[];
  vwl?: readonly VwlVertrag[];
  /** Beginn und Ende der Beschäftigung, JJJJ-MM-TT */
  eintritt: string;
  austritt: string | null;
  steuerklasse: 1 | 2 | 3 | 4 | 5 | 6;
  /** Faktor im Faktorverfahren in Tausendsteln; 1000 heißt ohne */
  faktor: number;
  /** Zahl der Kinderfreibeträge in Tausendsteln (0,5 = 500) */
  kinderfreibetraege: number;
  /** Kirchensteuermerkmal, null ohne Kirchensteuerpflicht */
  konfession: Konfession | null;
  kv: LohnKrankenversicherung;
  /** Merkmale der Pflegeversicherung (§ 55 Abs. 3 SGB XI) */
  pflege: { kinderlosenzuschlag: boolean; kinderUnter25: number };
  /** Umlagesätze der Krankenkasse; `u1` null ohne Teilnahme am U1-Verfahren */
  umlagen: { u1: BasisPoints | null; u2: BasisPoints };
  /** Nur im Minijob */
  minijob: { rvBefreit: boolean; pauschsteuer: boolean };
  /** Freibetrag und Hinzurechnungsbetrag im Monat aus den ELStAM */
  freibetrag?: Cents;
  hinzurechnung?: Cents;
  /** Dieselben für das Jahr, wie die Lohnsteuerbescheinigung sie nennt */
  freibetragJahr?: Cents;
  hinzurechnungJahr?: Cents;
  /** Vertragliche Sonderzahlungen im Jahr, etwa Weihnachtsgeld: zählen zum regelmäßigen Entgelt */
  sonderzahlungen?: Cents;
  /** false: Übergangsbereich nicht anwenden, obwohl das regelmäßige Entgelt darin liegt */
  uebergangsbereich?: boolean;
  /** Kurzfristige Beschäftigung (§ 8 Abs. 1 Nr. 2 SGB IV); `art` ist dann „minijob“ */
  kurzfristig?: Kurzfristig;
  /** Pauschale Lohnsteuer auf den ganzen Lohn statt der ELStAM: 25 % nach § 40a Abs. 1, 20 % nach Abs. 2a EStG */
  pauschal?: 20 | 25;
  /** Die Person trägt die pauschale Steuer selbst (§ 40 Abs. 3 Satz 2 EStG) */
  pauschsteuerSelbst?: true;
  /** Weitere Beschäftigungen im Monat und was aus ihnen folgt */
  mehrfach?: Mehrfach;
  /** Abweichungen von der Versicherung in allen Zweigen, etwa Ausbildung, Studium oder Rente */
  versicherung?: Versicherung;
  /** Beitrag an ein Versorgungswerk statt an die Rentenversicherung */
  versorgungswerk?: { name: string; firmenzahler: boolean };
  /** Die Person hat bestätigt, dass sie die Aktivrente nirgends sonst nutzt */
  aktivrenteBestaetigt?: true;
  /** Wohnsitz im Ausland, Freistellung oder Grenzgänger aus der Schweiz */
  ausland?: LohnAusland;
}

/** Bezüge, die wiederkehren und deshalb zum regelmäßigen Entgelt zählen, aus `regelmaessigeBezuege` */
export interface RegelmaessigeBezuege {
  /** Beitragspflichtig im Monat, auch anteilig aus Bezügen alle drei oder sechs Monate */
  monatlich: Cents;
  /** Beitragspflichtige Einmalzahlungen im Jahr */
  imJahr: Cents;
  /** Steuerpflichtiger laufender Lohn im Monat, für den voraussichtlichen Jahresarbeitslohn */
  steuerMonatlich: Cents;
}

type Sonderzahlungen = Pick<LohnStammdaten, "monatsgehalt" | "sonderzahlungen">;

/** Vertragliche Sonderzahlungen im Jahr. Steht dieselbe Zahlung in den Stammdaten und als jährlicher Bezug da, zählt sie einmal */
export const sonderzahlungenImJahr = (s: Pick<Sonderzahlungen, "sonderzahlungen">, r?: RegelmaessigeBezuege): Cents =>
  Math.max(s.sonderzahlungen ?? 0, r?.imJahr ?? 0);

/**
 * Regelmäßiges Monatsentgelt mit einem Zwölftel dessen, was mit hinreichender Sicherheit mindestens einmal im Jahr gezahlt
 * wird (§ 20 Abs. 2, § 8 Abs. 1 SGB IV, Geringfügigkeits-Richtlinien 2.2.1.1)
 */
export const regelmaessigesEntgelt = (s: Sonderzahlungen, r?: RegelmaessigeBezuege): Cents =>
  s.monatsgehalt + (r?.monatlich ?? 0) + Math.round(sonderzahlungenImJahr(s, r) / 12);

/** Kalenderjahr eines Minijobs: Bis zum Zwölffachen der Grenze darf ein einzelner Monat darüber liegen (Geringfügigkeits-Richtlinien 2.2.1.2) */
export interface MinijobJahr {
  /** Beitragspflichtiges Entgelt der Monate davor; ein unvorhersehbar überschrittener zählt mit dem üblichen Lohn */
  bisher: Cents;
  /** Was davon Einmalzahlungen waren */
  einmalig: Cents;
  /** Monate mit Lohn im Jahr und die davon nach diesem Monat */
  monate: number;
  rest: number;
}

export interface LohnabrechnungEingabe {
  jahr: number;
  /** 1 bis 12 */
  monat: number;
  stammdaten: LohnStammdaten;
  /** Bundesland der Betriebsstätte: Kirchensteuersatz und Pflegeversicherung in Sachsen */
  bundesland: Bundesland;
  /** Laufender Barlohn dieses Monats in Cent; ohne Angabe das Monatsgehalt. Der Sachbezug Dienstwagen kommt aus den Stammdaten hinzu */
  entgelt?: Cents;
  /** Minijob über der Geringfügigkeitsgrenze: der unvorhersehbare Grund (§ 8 Abs. 1b SGB IV) */
  ueberschreitung?: Ueberschreitung;
  /** Bezüge und Abzüge neben dem Grundlohn, aus `lohnposten` */
  posten?: readonly Lohnposten[];
  /** Zeiten ohne Lohn, etwa Krankengeld oder unbezahlt frei */
  fehlzeiten?: readonly Fehlzeit[];
  regelmaessig?: RegelmaessigeBezuege;
  /** Fahrten mit dem Dienstwagen, bei Einzelbewertung und Fahrtenbuch */
  dienstwagenFahrten?: DienstwagenFahrten;
  /** Betriebliche Altersversorgung: was die Monate davor im Jahr genutzt haben */
  vorsorgeStand?: VorsorgeAnteil;
  pfaendungen?: readonly LohnPfaendung[];
  /** Nur im Minijob; ohne Angabe gilt die Grenze für jeden einzelnen Monat */
  minijobJahr?: MinijobJahr;
  /** Stand des Jahres vor dem Monat; nötig für Einmalzahlungen */
  jahresstand?: Jahresstand;
  /** Vorjahr der Beschäftigung, für Einmalzahlungen von Januar bis März (§ 23a Abs. 4 SGB IV) */
  vorjahr?: Vorjahresstand;
  /** Arbeitslohn früherer Arbeitgeber dieses Jahres nach der Lohnsteuerbescheinigung (§ 39b Abs. 3 Satz 2 EStG) */
  vorarbeitgeber?: Cents;
  /** Lohn, den die Person im Jahr nach dem Austritt nach ihrer Angabe bei anderen bekommt; ohne Angabe hochgerechnet (R 39b.6 Abs. 3 LStR) */
  nachAustritt?: Cents;
  /** Spätere Monate des Jahres mit schon eingetragener Freistellung im Ausland; sie zählen nicht zum voraussichtlichen Jahresarbeitslohn */
  spaeterFreigestellt?: number;
  /** Offener Vorschuss vor dem Monat */
  vorschussOffen?: Cents;
  /** Unterschiede aus korrigierten Monaten, die mit diesem Lohn zu verrechnen sind */
  korrekturen?: readonly OffeneLohnkorrektur[];
  /** Wie der Betrieb das Gehalt eines Teilmonats berechnet, mit der Arbeitszeit je Wochentag ab Montag; ohne Angabe Kalendertage */
  teilmonat?: { methode: TeilmonatMethode; arbeitszeit: readonly number[] };
  /** Für Altersentlastungsbetrag und Regelaltersgrenze, JJJJ-MM-TT; ohne Angabe gilt beides als nicht erreicht */
  geburtsdatum?: string;
  /** Frühere kurzfristige Beschäftigungen des Kalenderjahres, auch hier im Betrieb */
  kurzfristigVorher?: readonly KurzfristigeZeit[];
  /** Mit 25 % pauschal: die anderen Monate der Beschäftigung, soweit sie abgerechnet sind; sonst zählen sie wie vereinbart */
  kurzfristigMonate?: readonly KurzfristigMonat[];
  /** Kirchensteuer auf pauschale Lohnsteuer: für alle zum ermäßigten Satz statt nur für Mitglieder zum vollen */
  kirchePauschal?: "vereinfacht";
  /** Lohnsteuer-Jahresausgleich mit der Abrechnung für Dezember: die übrigen Monate des Jahres */
  jahresausgleich?: { monate: readonly AusgleichMonat[]; unterbrechungen: number };
  /** Kurzarbeit in diesem Monat; der gezahlte Lohn steht in `entgelt` und den Posten */
  kurzarbeit?: KurzarbeitMonat;
}

export type TeilmonatMethode = "kalendertage" | "dreissigstel" | "arbeitstage";

/** Stand des Kalenderjahres vor dem Monat, aus dessen festgeschriebenen Abrechnungen */
export interface Jahresstand {
  /** Sozialversicherungstage der abgerechneten Monate, je Monat höchstens 30 */
  svTage: number;
  /** Davon mit Beiträgen zur Kranken- und Pflegeversicherung; nur, wenn es weniger sind */
  svTageKv?: number;
  /** Steuerpflichtiger Arbeitslohn mit sonstigen Bezügen */
  arbeitslohn: Cents;
  /** Davon sonstige Bezüge */
  sonstige?: Cents;
  /** Summen der monatlichen Beträge aus den ELStAM */
  freibetrag: Cents;
  hinzurechnung: Cents;
  /** Beitragspflichtiges Entgelt je Bemessungsgrenze */
  beitragspflichtig: { kv: Cents; pv: Cents; rvAv: Cents };
  /** Summe der Einmalzahlungen */
  einmalig: Cents;
  /** Merkmale des letzten Monats mit Beiträgen, wenn die Zahlung zu ihm gehört: nach dem Austritt oder in einer Ruhezeit (§ 23a Abs. 2 SGB IV) */
  zugeordnet?: Pick<LohnStammdaten, "kv" | "pflege">;
}

/** Beitragspflichtiges Entgelt des Vorjahres mit den Merkmalen seines letzten Monats */
export interface Vorjahresstand {
  svTage: number;
  beitragspflichtig: Jahresstand["beitragspflichtig"];
  zusatzbeitrag: BasisPoints;
  pflege: LohnStammdaten["pflege"];
}

/**
 * Ein Bestandteil des Entgelts mit den Angaben nach § 1 Abs. 2 Nr. 1 EBV: ob er sich auf den steuerpflichtigen
 * Arbeitslohn, das Sozialversicherungsbrutto und das Gesamtbrutto auswirkt und ob er laufend oder einmalig ist
 */
export interface Bestandteil {
  bezeichnung: string;
  betrag: Cents;
  laufend: boolean;
  steuerpflichtig: boolean;
  /** Pauschal besteuert nach § 40a Abs. 2 EStG (Minijob) */
  pauschalBesteuert: boolean;
  svPflichtig: boolean;
  gesamtbrutto: boolean;
  /** Steuern auf eine Einmalzahlung; in den Summen der Abrechnung enthalten, die Bescheinigung nennt sie getrennt (§ 1 Abs. 2 Nr. 3 EntgBV) */
  steuern?: Steuern;
  /** Angabe zur Einmalzahlung, mit der die Steuer gerechnet ist */
  vorarbeitgeber?: Cents;
  /** Nach dem Austritt: Lohn bei anderen, angegeben oder hochgerechnet; fehlt in Abrechnungen, die ohne ihn gerechnet sind */
  nachAustritt?: Cents;
  /** Lohnart (lohnarten.ts); fehlt in Abrechnungen aus der Zeit davor und beim Grundlohn */
  lohnart?: string;
  /** Hundertstelstunden und Satz je Stunde */
  menge?: number;
  satz?: Cents;
  /** Ohne Angabe Geld im Brutto; Sachbezüge stehen im Brutto und nicht in der Auszahlung, `netto` ändert nur die Auszahlung */
  wirkung?: Exclude<PostenWirkung, "geld">;
  /** Pauschale Steuer, die der Betrieb trägt (§ 40 Abs. 2, § 37b EStG); nicht in den Steuern der Abrechnung */
  pauschal?: Steuern & { satz: BasisPoints /** Kirchensteuer im vereinfachten Verfahren, Kz 47 */; vereinfacht?: true };
  /**
   * Sachbezug Dienstwagen: zählt zum Gesamtbrutto, wird aber nicht ausgezahlt (§ 1 Abs. 2 Nr. 6 EBV). Fehlt beim Barlohn
   * und in Abrechnungen aus der Zeit vor #2293; an ihm erkennen Buchung und Lohnkonto den Sachbezug einer Abrechnung
   */
  sachbezug?: "kfz";
  /** Eigene Bemessung der Umsatzsteuer, wo sie nicht 19/119 des Sachbezugs ist (Elektroauto, Nutzungsentgelt, Fahrrad) */
  umsatz?: SachbezugUmsatz;
  /** Betriebliche Altersversorgung: was von den Grenzen des Jahres genutzt ist */
  vorsorge?: VorsorgeAnteil;
  /** Davon als Aktivrente steuerfrei (§ 3 Nr. 21 EStG) */
  aktivrente?: Cents;
  /** Zahlung an einen Dritten: Vertrag oder Pfändung und der Betrag */
  dritte?: { id: string; betrag: Cents };
  /** Wegen einer Freistellung steuerfrei, mit der Zeile der Lohnsteuerbescheinigung */
  freistellung?: "16a" | "16b";
  /** Im Lohnsteuer-Jahresausgleich erstattet (§ 42b EStG); der Betrag ist die Summe */
  erstattung?: Steuern;
  /** Korrektur eines früheren Monats, die diese Zeile verrechnet */
  korrektur?: string;
}

/** Unterschied der Auszahlung nach der Korrektur eines Monats, soweit noch offen; negativ bei einer Überzahlung */
export interface OffeneLohnkorrektur {
  id: string;
  bezeichnung: string;
  offen: Cents;
}

export interface Steuern {
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
}

export interface Lohnabrechnung {
  stufe: "A" | "B" | "C";
  /** Stufe C: bis zur Gegenprobe mit einem Lohnprogramm oder der Steuerberatung nur als Entwurf zu verstehen */
  gegenpruefen: boolean;
  bestandteile: Bestandteil[];
  /** Gesamtbruttoentgelt (§ 1 Abs. 2 Nr. 2 Buchst. c EBV) */
  brutto: Cents;
  /** Steuerpflichtiger Arbeitslohn, laufend (RE4 im PAP) und einmalig (SONSTB) */
  steuerBrutto: Cents;
  /** Sozialversicherungsbruttoentgelt; auch beitragsfreier Lohn für Umlagen und Unfallversicherung, Unterlagen nennen `ausgewiesenesSvBrutto` */
  svBrutto: Cents;
  /** Pauschal besteuerte Bezüge nach § 40a Abs. 2 EStG */
  pauschalBrutto: Cents;
  /** Sachbezug Dienstwagen: im Gesamtbrutto und im steuerpflichtigen Arbeitslohn enthalten, aber nicht ausgezahlt (§ 1 Abs. 2 Nr. 6 EBV) */
  sachbezugKfz: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  sv: SvBeitraege;
  /** Gesamtbrutto abzüglich Steuern und Anteile des Beschäftigten zur Sozialversicherung (§ 1 Abs. 2 Nr. 4 EBV) */
  netto: Cents;
  /** Netto zuzüglich Zuschuss zur privaten Kranken- und Pflegeversicherung, abzüglich des Sachbezugs Dienstwagen (§ 1 Abs. 2 Nr. 5 bis 7 EBV) */
  auszahlung: Cents;
  /** Steuer- und Sozialversicherungstage im Abrechnungszeitraum (§ 1 Abs. 1 Nr. 6 EBV) */
  steuertage: number;
  svTage: number;
  /** Hinweise, die die Rechnung nicht verhindern */
  hinweise: string[];
}

export type LohnabrechnungErgebnis =
  | ({ ok: true } & Lohnabrechnung)
  | { ok: false; grund: "nicht-hinterlegt" | "nicht-unterstuetzt" | "ungueltig"; meldung: string };
