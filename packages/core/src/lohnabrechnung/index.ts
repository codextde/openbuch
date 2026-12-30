import { lohnkirchensteuer, lohnsteuer, type LohnsteuerEingabe, lohnsteuerSonstigerBezug } from "../lohnsteuer/index.ts";
import { mitFreigrenzen } from "../lohnarten.ts";
import { type Cents, formatEuro } from "../money.ts";
import { type SvBeitraege, sozialversicherung, sozialversicherungJahr } from "../sozialversicherung/index.ts";
import { altersentlastung, regelaltersgrenze } from "./alter.ts";
import { dienstwagenPosten, mitDienstwagen } from "./dienstwagen-bezug.ts";
import { dienstwagenImMonat, dienstwagenUngueltig, sachbezugKfzAus } from "./dienstwagen.ts";
import { monatsgrenzen, monatsname } from "./kalender.ts";
import { postenBestandteile, postenSummen, vorschussVerrechnen } from "./posten.ts";
import {
  type Bestandteil,
  type LohnabrechnungEingabe,
  type LohnabrechnungErgebnis,
  type LohnDienstwagen,
  type LohnStammdaten,
  regelmaessigesEntgelt,
  type Steuern,
} from "./typen.ts";
import { fehlzeitHinweis, hinweise, postenHinweise, schwankungHinweis } from "./hinweise.ts";
import { jahresprognose, svEingabe } from "./sv-eingabe.ts";
import { werteStand } from "./werte-stand.ts";
import { type Abrechnungszeitraum, abrechnungszeitraum, anteiligesGehalt, tagesfreibetrag } from "./zeitraum.ts";

export { monatsgrenzen, monatsname } from "./kalender.ts";
export { nachDemNetto, pauschaleSteuern, steuerfreieBezuege, vorschussWirkung } from "./posten.ts";
export { type Fehlzeit, type Monatstage, monatstage } from "./fehlzeiten.ts";
export { abrechnungszeitraum, anteiligesGehalt, TEILMONAT_METHODEN } from "./zeitraum.ts";
export { BESCHAEFTIGUNGSARTEN, KONFESSIONEN, regelmaessigesEntgelt } from "./typen.ts";
export type {
  Beschaeftigungsart,
  Bestandteil,
  Jahresstand,
  Konfession,
  Lohnabrechnung,
  LohnabrechnungEingabe,
  LohnabrechnungErgebnis,
  LohnDienstwagen,
  LohnKrankenversicherung,
  LohnStammdaten,
  MinijobJahr,
  RegelmaessigeBezuege,
  Steuern as LohnSteuern,
  TeilmonatMethode,
  Vorjahresstand,
} from "./typen.ts";
export { vorlaeufigText } from "./werte-stand.ts";
export { DIENSTWAGEN_LISTENPREIS_MIN, dienstwagenSachbezug, sachbezugKfzAus } from "./dienstwagen.ts";
export { DIENSTWAGEN_LOHNART, mitDienstwagen } from "./dienstwagen-bezug.ts";
export { lohnkonto, lohnkontoArt, lohnkontoCsv, lohnkontoSachbezug, type Lohnkonto, type LohnkontoMitarbeiter, type LohnkontoZeile } from "./lohnkonto.ts";

/*
 * Lohnabrechnung eines Monats aus den Stammdaten eines Mitarbeiters. Gerechnet wird nur mit den Rechenkernen
 * `lohnsteuer` (PAP des BMF), `lohnkirchensteuer` und `sozialversicherung`; hier entstehen nur deren Eingaben aus den
 * Stammdaten und die Summen der Abrechnung nach § 1 Abs. 2 der Entgeltbescheinigungsverordnung (EBV,
 * https://www.gesetze-im-internet.de/entgbv/__1.html). Was Haben nicht sicher kann, kommt als Fehlerwert zurück
 * und wird nicht gerechnet (docs/lohn.md, „Was Haben abrechnet“).
 */

type Fehler = Extract<LohnabrechnungErgebnis, { ok: false }>;
const fehler = (grund: Fehler["grund"], meldung: string): Fehler => ({ ok: false, grund, meldung });

const ganzNichtNegativ = (n: number) => Number.isSafeInteger(n) && n >= 0;
/** Einmaliges nach dem Austritt gehört zum letzten Monat desselben Jahres (§ 23a Abs. 2 SGB IV); laufender Lohn in seinen Monat */
function nachAustritt(e: LohnabrechnungEingabe): Abrechnungszeitraum | null {
  const { austritt } = e.stammdaten;
  if (austritt === null || austritt >= monatsgrenzen(e.jahr, e.monat).erster || !e.posten?.length) return null;
  return { tage: 0, svTage: 0, lohntage: 0, lohnzeiten: [], teilmonat: false, von: austritt, bis: austritt };
}

function zeitraumDes(e: LohnabrechnungEingabe): Fehler | { z: Abrechnungszeitraum } {
  if (!Number.isInteger(e.jahr) || !Number.isInteger(e.monat) || e.monat < 1 || e.monat > 12) return fehler("ungueltig", "Der Monat ist ungültig.");
  const imMonat = abrechnungszeitraum(e.jahr, e.monat, e.stammdaten.eintritt, e.stammdaten.austritt, e.fehlzeiten);
  if (imMonat && imMonat.lohnzeiten.length > 0) return { z: imMonat };
  if (imMonat) {
    return fehler(
      "ungueltig",
      `Im ${monatsname(e.jahr, e.monat)} gibt es laut den Anlässen im SV-Meldeportal keinen Lohn. Vermerk den Monat bei der Person unter „Kein Lohn“ als ruhend.`,
    );
  }
  const z = nachAustritt(e);
  if (!z) return fehler("ungueltig", `Im ${monatsname(e.jahr, e.monat)} besteht keine Beschäftigung.`);
  if (!e.stammdaten.austritt?.startsWith(String(e.jahr))) {
    return fehler(
      "nicht-unterstuetzt",
      "Eine Zahlung im Jahr nach dem Austritt rechnet OpenBuch nicht (§ 23a Abs. 2 und 4 SGB IV). Lass sie extern abrechnen.",
    );
  }
  if (e.posten!.some((p) => p.steuer === "laufend" || p.sv === "laufend")) {
    return fehler(
      "ungueltig",
      "Nach dem Austritt gibt es nur Einmaliges. Laufenden Lohn trägst du im Monat nach, für den er zusteht: dessen Abrechnung stornieren.",
    );
  }
  return { z };
}

/** Grundlohn des Monats: Entgelt laut Angabe, beim Stundenlohn aus den Stunden (Posten), sonst das anteilige Gehalt */
function grundlohn(e: LohnabrechnungEingabe, z: Abrechnungszeitraum): Fehler | { entgelt: Cents } {
  const s = e.stammdaten;
  if (z.tage === 0) return { entgelt: 0 };
  if (s.stundenlohn !== undefined) {
    if (e.posten?.some((p) => p.lohnart === "stunden")) return { entgelt: 0 };
    return fehler("ungueltig", `Die Stunden für ${monatsname(e.jahr, e.monat)} fehlen.`);
  }
  if (e.entgelt !== undefined) return { entgelt: e.entgelt };
  const { methode, arbeitszeit } = e.teilmonat ?? { methode: "kalendertage", arbeitszeit: [] };
  const entgelt = anteiligesGehalt(s.monatsgehalt, z, e.jahr, e.monat, methode, arbeitszeit);
  return entgelt === null ? fehler("ungueltig", "Für einen Teilmonat nach Arbeitstagen fehlt die Arbeitszeit je Wochentag in den Stammdaten.") : { entgelt };
}

/** Fälle, die Haben je Beschäftigungsart nicht rechnet; gibt die erste Beanstandung zurück. `wagen` ist der Dienstwagen des Monats */
function nichtUnterstuetzt(e: LohnabrechnungEingabe, wagen: LohnDienstwagen | null): string | null {
  const s = e.stammdaten;
  const pruefungen: [boolean, string][] = [
    [s.steuerklasse === 6, "Steuerklasse VI (weiteres Dienstverhältnis)"],
    [s.art === "ggf" && s.kv.art === "privat" && s.kv.arbeitgeberzuschuss > 0, "einem Zuschuss zur Krankenversicherung für Gesellschafter-Geschäftsführer"],
    // Bei Gesellschaftern in der Regel eine verdeckte Gewinnausschüttung (§ 8 Abs. 3 Satz 2 KStG)
    [s.art === "ggf" && (e.posten ?? []).some((p) => p.zuschlag), "steuerfreien Zuschlägen für Gesellschafter-Geschäftsführer"],
    [s.art === "minijob" && !s.minijob.pauschsteuer, "einem Minijob mit Lohnsteuer nach den ELStAM statt Pauschsteuer"],
    [
      s.art === "minijob" && (e.posten ?? []).some((p) => p.steuer === "abfindung" || p.steuer === "pauschal30"),
      "einer Abfindung oder einem Geschenk nach § 37b EStG im Minijob",
    ],
    [s.art === "minijob" && wagen !== null, "einem Dienstwagen im Minijob"],
    [wagen !== null && wagen.antrieb !== "verbrenner", "einem Elektro- oder Hybridfahrzeug als Dienstwagen"],
  ];
  const offen = pruefungen.find(([gilt]) => gilt)?.[1];
  if (offen) return `Die Abrechnung mit ${offen} ist nicht unterstützt.`;
  // Ab dem Monat nach der Regelaltersgrenze sind Rentner in der Arbeitslosen- und meist in der Rentenversicherung frei (§ 28
  // Abs. 1 Nr. 1 SGB III, § 5 Abs. 4 SGB VI); der Arbeitgeber zahlt seinen Anteil weiter
  if (s.art === "beschaeftigt" && e.geburtsdatum && regelaltersgrenze(e.geburtsdatum) < monatsgrenzen(e.jahr, e.monat).erster) {
    return "Nach der Regelaltersgrenze gelten andere Beitragsgruppen, je nach Rente. Das rechnet OpenBuch nicht; lass die Person extern abrechnen.";
  }
  return null;
}

function pruefeBetraege(s: LohnStammdaten, entgelt: Cents): string | null {
  const pruefungen: [boolean, string][] = [
    [ganzNichtNegativ(s.monatsgehalt) && s.monatsgehalt > 0, "Das Monatsgehalt muss ein positiver Betrag in Cent sein"],
    [ganzNichtNegativ(entgelt), "Das Entgelt des Monats muss ein positiver Betrag in Cent sein"],
    [
      s.kv.art === "gesetzlich" || (ganzNichtNegativ(s.kv.basisbeitrag) && ganzNichtNegativ(s.kv.arbeitgeberzuschuss)),
      "Die Beiträge zur privaten Versicherung müssen ganze Beträge in Cent sein",
    ],
  ];
  return pruefungen.find(([gilt]) => !gilt)?.[1] ?? (s.dienstwagen ? dienstwagenUngueltig(s.dienstwagen) : null);
}

/** Zahl der Beitragsabschläge in der Pflegeversicherung für das 2. bis 5. Kind unter 25 (PVA im PAP) */
const pva = (kinderUnter25: number) => Math.min(Math.max(kinderUnter25 - 1, 0), 4) as 0 | 1 | 2 | 3 | 4;

/** Eingabe des PAP für einen Monat: ohne SV-Pflicht ohne Renten- und Arbeitslosenversicherung (KRV, ALV) */
function lohnsteuerEingabe(e: LohnabrechnungEingabe, entgelt: Cents, zuschuss: Cents): LohnsteuerEingabe {
  const s = e.stammdaten;
  const ohneSv = s.art === "ggf" ? 1 : 0;
  const kv =
    s.kv.art === "privat"
      ? { PKV: 1 as const, PKPV: s.kv.basisbeitrag, PKPVAGZ: zuschuss }
      : {
          PKV: 0 as const,
          KVZ: s.kv.zusatzbeitrag,
          PVS: e.bundesland === "SN" ? (1 as const) : (0 as const),
          PVZ: s.pflege.kinderlosenzuschlag ? (1 as const) : (0 as const),
          PVA: pva(s.pflege.kinderUnter25),
        };
  return {
    LZZ: 2,
    RE4: entgelt,
    STKL: s.steuerklasse,
    ZKF: s.kinderfreibetraege,
    KRV: ohneSv,
    ALV: ohneSv,
    R: s.konfession ? 1 : 0,
    ...(s.faktor !== 1000 ? { f: s.faktor } : {}),
    LZZFREIB: s.freibetrag ?? 0,
    LZZHINZU: s.hinzurechnung ?? 0,
    ...(e.geburtsdatum ? altersentlastung(e.geburtsdatum, e.jahr) : {}),
    ...kv,
  };
}

const BEZEICHNUNG = { ggf: "Geschäftsführergehalt", minijob: "Lohn Minijob", beschaeftigt: "Gehalt" } as const;

function bestandteil(s: LohnStammdaten, entgelt: Cents): Bestandteil {
  const pauschal = s.art === "minijob";
  return {
    bezeichnung: BEZEICHNUNG[s.art],
    betrag: entgelt,
    laufend: true,
    steuerpflichtig: !pauschal,
    pauschalBesteuert: pauschal,
    svPflichtig: s.art !== "ggf",
    gesamtbrutto: true,
  };
}

const OHNE_STEUERN: Steuern = { lohnsteuer: 0, soli: 0, kirchensteuer: 0 };

/**
 * Steuern auf den laufenden Arbeitslohn; im Minijob mit Pauschsteuer keine (die trägt der Arbeitgeber, `sv.pauschsteuer`). Ein
 * Teilmonat rechnet mit dem Lohn je Kalendertag und der Tagestabelle (R 39b.5 Abs. 2 Satz 4 LStR).
 */
function steuern(e: LohnabrechnungEingabe, entgelt: Cents, zuschuss: Cents, z: Abrechnungszeitraum): Fehler | Steuern {
  const s = e.stammdaten;
  if (s.art === "minijob" || entgelt === 0) return OHNE_STEUERN;
  const jeTag = z.teilmonat;
  if (jeTag && s.hinzurechnung) return fehler("nicht-unterstuetzt", "Ein Teilmonat mit Hinzurechnungsbetrag ist nicht unterstützt.");
  const monat = lohnsteuerEingabe(e, jeTag ? Math.floor(entgelt / z.tage) : entgelt, zuschuss);
  const lst = lohnsteuer(e.jahr, jeTag ? { ...monat, LZZ: 4, LZZFREIB: tagesfreibetrag(s.freibetrag ?? 0) } : monat);
  if (!lst.ok) return lst;
  const tage = jeTag ? z.tage : 1;
  return { lohnsteuer: lst.LSTLZZ * tage, soli: lst.SOLZLZZ * tage, kirchensteuer: s.konfession ? lohnkirchensteuer(lst.BK, e.bundesland) * tage : 0 };
}

/**
 * Steuern auf Einmaliges neben dem laufenden Lohn (§ 39b Abs. 3 EStG). Zum voraussichtlichen Jahresarbeitslohn zählt bis
 * Dezember auch der Rest des Jahres, selbst wenn die Beschäftigung vorher endet (R 39b.6 Abs. 2 LStR); nach dem Austritt nicht.
 */
function steuernEinmalig(e: LohnabrechnungEingabe, betrag: { laufend: Cents; einmalig: Cents; abfindung: Cents }, zuschuss: Cents): Fehler | Steuern {
  const s = e.stammdaten;
  const jahr = e.jahresstand;
  if (s.art === "minijob" || !jahr) return OHNE_STEUERN;
  const beendet = s.austritt !== null && s.austritt < monatsgrenzen(e.jahr, e.monat).erster;
  const restmonate = beendet ? 0 : 12 - e.monat;
  const lst = lohnsteuerSonstigerBezug(e.jahr, lohnsteuerEingabe(e, betrag.laufend, zuschuss), {
    SONSTB: betrag.einmalig,
    SONSTENT: betrag.abfindung,
    JRE4: jahr.arbeitslohn + (e.vorarbeitgeber ?? 0) + betrag.laufend + restmonate * (s.monatsgehalt + (e.regelmaessig?.steuerMonatlich ?? 0)),
    JFREIB: jahr.freibetrag + (13 - e.monat) * (s.freibetrag ?? 0),
    JHINZU: jahr.hinzurechnung + (13 - e.monat) * (s.hinzurechnung ?? 0),
  });
  if (!lst.ok) return lst;
  return { lohnsteuer: lst.STS, soli: lst.SOLZS, kirchensteuer: s.konfession ? lohnkirchensteuer(lst.BKS, e.bundesland) : 0 };
}

const STUFE = { ggf: "A", minijob: "B", beschaeftigt: "C" } as const;

/**
 * Ein Minijob ist es nur, wenn auch das regelmäßige Entgelt mit den vertraglichen Sonderzahlungen die Grenze nicht
 * übersteigt (§ 8 Abs. 1 Nr. 1 SGB IV); ein einzelner niedriger Monat ändert daran nichts.
 */
function regelmaessigUeberMinijob({ jahr, stammdaten: s, regelmaessig }: LohnabrechnungEingabe): string | null {
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  const entgelt = regelmaessigesEntgelt(s, regelmaessig);
  if (s.art !== "minijob" || grenze === undefined || entgelt <= grenze) return null;
  return `Regelmäßig sind es${entgelt === s.monatsgehalt ? "" : regelmaessig ? " mit den wiederkehrenden Bezügen" : " mit den Sonderzahlungen"} ${formatEuro(entgelt)} im Monat, ein Minijob endet bei ${formatEuro(grenze)}. Ändere die Beschäftigungsart in „Sozialversicherungspflichtig beschäftigt“.`;
}

const steuersumme = (st: Steuern) => st.lohnsteuer + st.soli + st.kirchensteuer;

/** Steuerpflichtiges und beitragspflichtiges Entgelt des Monats, laufend und einmalig, mit Dienstwagen und den Posten nach ihren Freigrenzen */
function bezuege(e: LohnabrechnungEingabe, z: Abrechnungszeitraum, wagen: LohnDienstwagen | null) {
  const grund = grundlohn(e, z);
  if ("ok" in grund) return grund;
  const { posten, hinweise } = mitFreigrenzen([...(wagen ? dienstwagenPosten(wagen) : []), ...(e.posten ?? [])]);
  const summen = postenSummen(posten);
  const laufend = grund.entgelt + summen.steuerLaufend;
  const svLaufend = grund.entgelt + summen.svLaufend;
  const ungueltig = pruefeBetraege(e.stammdaten, laufend);
  if (ungueltig) return fehler("ungueltig", `${ungueltig}.`);
  if (laufend === 0 && z.tage > 0) return fehler("ungueltig", "Das Entgelt des Monats fehlt.");
  if ((summen.steuerEinmalig > 0 || summen.svEinmalig > 0) && !e.jahresstand) return fehler("ungueltig", "Für die Einmalzahlung fehlt der Stand des Jahres.");
  return { entgelt: grund.entgelt, posten, hinweise, summen, laufend, svLaufend };
}

/**
 * Abrechnung eines Monats mit laufendem Entgelt, dem Sachbezug für einen Dienstwagen (dienstwagen.ts) und den Bezügen und
 * Abzügen daneben; ein Teilmonat rechnet anteilig. Die Fälle aus `nichtUnterstuetzt` gibt es nicht; die Rechenkerne lehnen
 * ihre eigenen Fälle selbst ab.
 */
export function lohnabrechnung(eingabe: LohnabrechnungEingabe): LohnabrechnungErgebnis {
  const s = eingabe.stammdaten;
  const zeitraum = zeitraumDes(eingabe);
  if ("ok" in zeitraum) return zeitraum;
  const { z } = zeitraum;
  const wagen = z.tage > 0 ? dienstwagenImMonat(s.dienstwagen, monatsgrenzen(eingabe.jahr, eingabe.monat)) : null;
  const regelmaessig = wagen ? mitDienstwagen(eingabe.regelmaessig, s, eingabe.jahr, eingabe.monat) : eingabe.regelmaessig;
  const e: LohnabrechnungEingabe = { ...eingabe, ...(regelmaessig ? { regelmaessig } : {}) };
  const b = bezuege(e, z, wagen);
  if ("ok" in b) return b;
  const { summen } = b;
  const offen = nichtUnterstuetzt(e, wagen);
  if (offen) return fehler("nicht-unterstuetzt", offen);
  const sv = sozialversicherung(e.jahr, svEingabe(e, b.svLaufend, summen.svEinmalig, z));
  if (!sv.ok) return sv;
  const keinMinijob = regelmaessigUeberMinijob(e);
  if (keinMinijob) return fehler("ungueltig", keinMinijob);
  const { ok: _, ...beitraege } = sv;
  const imMonat = b.svLaufend + summen.svEinmalig;
  const schwankung = schwankungHinweis(e.jahr, imMonat, beitraege, e.minijobJahr ? jahresprognose(e, e.minijobJahr, b.svLaufend, summen.svEinmalig) : null);
  const zuschuss = beitraege.zuschuss ? beitraege.zuschuss.kv + beitraege.zuschuss.pv : s.kv.art === "privat" ? s.kv.arbeitgeberzuschuss : 0;
  const st = steuern(e, b.laufend, zuschuss, z);
  if ("ok" in st) return st;
  const einmal = summen.steuerEinmalig;
  const stEinmal = einmal > 0 ? steuernEinmalig(e, { laufend: b.laufend, einmalig: einmal, abfindung: summen.abfindung }, zuschuss) : null;
  if (stEinmal && "ok" in stEinmal) return stEinmal;
  const minijob = s.art === "minijob";
  const brutto = b.entgelt + summen.brutto;
  const summe = {
    lohnsteuer: st.lohnsteuer + (stEinmal?.lohnsteuer ?? 0),
    soli: st.soli + (stEinmal?.soli ?? 0),
    kirchensteuer: st.kirchensteuer + (stEinmal?.kirchensteuer ?? 0),
  };
  const netto = brutto - steuersumme(summe) - beitraege.arbeitnehmer;
  const { auszahlung, posten: verrechnung } = vorschussVerrechnen(netto - summen.sachbezug + summen.netto + zuschuss, e.vorschussOffen ?? 0);
  const svBrutto = s.art === "ggf" ? 0 : imMonat;
  const bestandteile = [
    ...(b.entgelt > 0 ? [bestandteil(s, b.entgelt)] : []),
    ...postenBestandteile(b.posten, s, e.bundesland, { steuern: stEinmal, vorarbeitgeber: e.vorarbeitgeber }),
    ...verrechnung,
  ];
  const werte = werteStand(e.jahr, beitraege, { kinderlos: s.pflege.kinderlosenzuschlag });
  const mitStand: SvBeitraege = werte ? { ...beitraege, werte } : beitraege;
  return {
    ok: true,
    stufe: STUFE[s.art],
    gegenpruefen: s.art === "beschaeftigt",
    bestandteile,
    brutto,
    steuerBrutto: minijob ? 0 : b.laufend + einmal,
    svBrutto,
    pauschalBrutto: minijob ? b.laufend + einmal : 0,
    sachbezugKfz: sachbezugKfzAus(bestandteile),
    ...summe,
    sv: mitStand,
    netto,
    auszahlung,
    steuertage: z.teilmonat ? z.tage : z.tage === 0 ? 0 : 30,
    svTage: s.art === "ggf" ? 0 : z.svTage,
    hinweise: [...hinweise(s, mitStand, summen.svEinmalig), ...fehlzeitHinweis(z), ...schwankung, ...b.hinweise, ...postenHinweise(b.posten, s, verrechnung)],
  };
}
