import { erstatteteSteuern } from "../lohnabrechnung/jahresausgleich.ts";
import { pauschaleSteuern } from "../lohnabrechnung/posten.ts";
import { bescheinigungZeilen } from "../lohnarten.ts";
import { werteAus } from "../lohnsteuerbescheinigung-werte.ts";
import type { LstaZeitraum } from "../lohnsteuer-anmeldung.ts";
import type { Cents } from "../money.ts";
import type { Bundesland } from "../steuernummer.ts";
import { dlsCsv, type DlsFeld, dlsFeldliste, type DlsWerte } from "./dls-format.ts";
import { type DlsLohnart, type DlsLohnartBetrag, dlsLohnarten, type DlsLohnzeilen, type EigeneLohnart, MEHRJAEHRIG } from "./dls-lohnarten.ts";

/*
 * Lohnkonten für die Lohnsteuer-Außenprüfung: Digitale LohnSchnittstelle (DLS), Teil Lohn, Datensatzbeschreibung 2027.1 des BZSt
 * (§ 41 Abs. 1 Satz 7 EStG, § 4 Abs. 2a LStDV).
 * https://www.bzst.de/DE/Unternehmen/Aussenpruefungen/DigitaleLohnschnittstelle/digitalelohnschnittstelle_node.html
 *
 * - Je Kalenderjahr ein Datenbestand mit allem, was das Jahr im Abrechnungs-, Anmeldungs- oder Zahlungszeitpunkt berührt; ein Monat
 *   kann deshalb in zwei Jahren stehen (Fragen und Antworten 2027.1, Nr. 11 und 13).
 * - Eine Korrektur steht mit dem Unterschied zur vorigen Abrechnung und dem nächsten Abrechnungszähler da, nie als Storno (Nr. 14, 15).
 *   Angemeldet wird sie im Zeitraum ihres Zahltags; bleibt der gleich, ist es dort eine berichtigte Anmeldung.
 * - Der Änderungszähler beginnt je Person und Jahr mit 1 und steigt mit jeder Änderung der Arbeitnehmerstammdaten (Nr. 16).
 * - Alle Felder der Beschreibung stehen in jeder Datei, auch die früherer Jahre; sie bleiben leer.
 */

export const DLS_LOHN_VERSION = "2027.1";
/** Erstes Jahr, für das OpenBuch Lohn abrechnet */
export const DLS_LOHN_AB = 2025;

const ZEITRAUM = "Abr_Jahr:0 Abr_Mon:0 Anm_Jahr:0 Anm_Ztr:0";
const FELDER = {
  Programminfo: `
    Softwarehersteller:t Softwarebezeichnung:t Version:t Branche:t Anschrift:t Ort:t Kontakt_Tel:t Kontakt_eMail:t Hersteller_ID:t
    DLS_Version:t`,
  Arbeitgeberstammdaten: `
    AG_ST_Nr:t AG_Name:t AG_Strasse_Nr:t AG_Plz:t AG_Ort:t Org_Einh_1:t Org_Einh_2:t Betr_FA_Name:t BUFA_Nr_BFA:t`,
  Arbeitnehmerstammdaten: `
    ${ZEITRAUM} Aend_Zahl:0 Pers_Nr:t ID_Nr:t AN_Vorname:t AN_Nachname:t AN_Geb_Name:t AN_Titel:t AN_Strasse_Nr_HW:t AN_PLZ_HW:t
    AN_Ort_HW:t AN_Land_HW:t Geb_Dat:d Geschl:t AN_Bank:t AN_BLZ:t AN_Kto_Nr:t Eintritt:d Austritt:d Eintritt2:d Austritt2:d
    Eintritt_L:d Austritt_L:d EKM_FWA:0 St_Kl:0 AN_Konf:t EG_Konf:t KFB:1 Stpfl:t DBA:t ATE:t Grenzg:t JFB:2 MFB:2 HZB:2 Tab:t
    eTIN_Nr:t Berufs_Bez:t IBAN:t BIC:t AN_Strasse_Nr_NW:t AN_Plz_NW:t AN_Ort_NW:t AN_Land_NW:t Gerf_Besch_2vH:t Heuer_KZ:t ATZ_Beg:d
    ATZ_Ende:d Woech_Arbz:2 AE_Betrag:2 V_Empf_KZ:t V_Empf_Beg:d V_Empf_Ende:d V_Empf_Jahr:t V_Empf_B_M:t V_Empf_E_M:t StKl_Faktor:3
    Werk_AN_Strasse_Nr:t Werk_AN_PLZ:t Werk_AN_Ort:t Zuschl_PV_Ort:t Zuschl_PV_Kind:t PV_Kind_Anzahl:0 Aufst_RV:t ZB_ges_vH:2
    ELSTAM_Abruf:t ELSTAM_Abruf_Dat:d Werk_AN_Org:t Werk_AN_U_Org:t`,
  Lohnartenstammdaten: `
    LA_Nr:t LA_Beginn:d LA_Ende:d LA_Bez:t NBA_Schl:t KZ_LSt_Anm:t Nr_e_LSt_Besch:t Ges_Brutto:t St_Brutto:t Vers_bez:t P_So_Bez:t
    Mahlz_Betr:t Mahlz_Dritter:t Betr_Veranst:t Erhol_Beih:t Verpfl_Kost:t PC_Zusch:t E_LadeVor:t Fahrtk_Zusch:t BAV_Kap:t BAV_Uml:t
    BAV:t ZV_Uml:t GUV:t kfb_Aush:t Aush_LuF:t gfb_Aush_2vH:t gfb_Aush_20vH:t Sachpr_Kubi:t P_Sachzu:t Abwaelz_PLSt:t Nettozu:t
    GL_3b:t GLZ_3b:t Entsch_Verl_AP:t betr_F_Rad:t pausch_OEPNV:t SB_Bef_Whg_eT:t Zusch_Whg_eT:t pausch_beschr_Stpfl:t
    pausch_stfr_Grund:t`,
  Lohnartenabrechnungsdaten: `
    ${ZEITRAUM} Zahl_Datum:d Aend_Zahl:0 Abr_Zahl:0 Pers_Nr:t ID_Nr:t LA_Nr:t LA_Bez:t St_Schl:t Z_Einheit:t Z_Menge:2 Z_Basis:2
    Z_Prozent:2 Betrag:2 PSt_Satz:2`,
  Lohnkontendaten: `
    ${ZEITRAUM} Zahl_Datum:d Aend_Zahl:0 Abr_Zahl:0 Pers_Nr:t ID_Nr:t Anz_U:t GB_S:t GB_B:t GB_F:t GB_FR:t GB_M:t GB:t St_Brutto:2
    LSt_nach_JA:2 SolZ:2 KiSt_AN:2 KiSt_EG:2 Vers_Bez:2 Vers_Bez_stbeg_mKj:2 Vers_Bez_mKj:2 eb_AL_Ent:2 AL_mKj_Ent:2 LSt_eb_Bez:2
    Solz_eb_Bez:2 KiSt_AN_eb_Bez:2 KiSt_EG_eb_Bez:2 LoEL:2 LoEL_KUG:2 stfr_AL_DBA:2 stfr_AL_ATE:2 stfr_AL_AR:2 stfr_AGL_FWA:2
    p_AGL_FWA:2 neb_AL_Ent:2 stfr_VerpflZ_AuswT:2 stfr_AGL_dHH:2 RV_AG_ges:2 RV_AG_bst:2 RV_AN_ges:2 RV_AN_bst:2 KV_PV_AG:2 gKV_AG:2
    pKV_AG:2 gPV_AG:2 KV_AN:2 PV_AN:2 AV_AN:2 priv_KV_PV:2 BMG_VERSFB:2 Sterb_Kap_Abf_NzVB:2 KiGe:2 FB_DBA_TR:2 BMG_p_St:2 P_LSt:2
    P_SolZ:2 P_KiSt:2 BMG_p_St37b:2 P_LSt_37b:2 BMG_Knapp:2 P_LSt_Knapp:2 BMG_Kammer_HB:2 BMG_Kammer_SL:2 Kammer_HB:2 Kammer_SL:2
    SV_AN:2 St_Tage:0 LSt_vor_JA:2 Ausz_Betr:2 BAV_Foerd:2 BAV_Ref_2016:2 VermBet_stfr:2 VermBet_stpfl:2 priv_KV_PV_Pflicht:2
    priv_KV_PV_Basis:2`,
  Sozialversicherungsdaten: `
    ${ZEITRAUM} Aend_Zahl:0 Pers_Nr:t ID_Nr:t SV_Nr:t PGRS:t BGRS:t TaetS:t Betr_Nr_UVT:t Kassenbez:t Betr_Nr_KK:t Betr_Nr_AG:t
    SV_Tage:0 StaatAngSchl:t`,
} as const;

export type DlsLohnDatei = keyof typeof FELDER;
export const DLS_LOHN_DATEIEN = Object.keys(FELDER) as DlsLohnDatei[];
export const dlsLohnFelder = (datei: DlsLohnDatei): DlsFeld[] => dlsFeldliste(FELDER[datei]);

/** Stammdaten, wie sie bei der Abrechnung galten */
export interface DlsPerson {
  personalnummer: string;
  steuerId: string;
  vorname: string;
  nachname: string;
  geburtsname: string;
  titel: string;
  strasse: string;
  plz: string;
  ort: string;
  geburtsdatum: string;
  iban: string;
  /** Beschäftigungen in diesem Betrieb, die erste zuerst; die letzte ist diese */
  beschaeftigungen: readonly { eintritt: string; austritt: string | null }[];
  /** Vereinbarte Stunden je Woche in Hundertsteln; null ohne Angabe */
  wochenstunden: number | null;
  /** Letzter Abruf der ELStAM bis zum Ende des Monats, JJJJ-MM-TT; null ohne Abruf */
  elstamAbruf: string | null;
  svNummer: string;
  personengruppe: string;
  beitragsgruppen: string;
  taetigkeitsschluessel: string;
  krankenkasse: string;
  krankenkasseBetriebsnummer: string;
  staatsangehoerigkeit: string;
}

/** Eine festgeschriebene Abrechnung, auch eine stornierte */
export interface DlsAbrechnung extends DlsLohnzeilen {
  jahr: number;
  monat: number;
  zahltag: string;
  /** Zeitpunkt des Festschreibens; danach zählen Abrechnungen und Änderungen */
  festgeschrieben: string;
  /** Tag des Stornos */
  storniert: string | null;
  /** Anmeldungszeitraum, in dem die Lohnsteuer steht: nach dem Zahltag (lohnsteuer-anmeldung.ts) */
  anmeldung: LstaZeitraum;
  person: DlsPerson;
  steuerBrutto: Cents;
  svBrutto: Cents;
  pauschalBrutto: Cents;
  steuertage: number;
}

export interface DlsLohn {
  jahr: number;
  software: { hersteller: string; name: string; version: string };
  arbeitgeber: {
    name: string;
    strasse: string;
    plz: string;
    ort: string;
    /** Steuernummer der lohnsteuerlichen Betriebsstätte im ELSTER-Format */
    steuernummer: string;
    finanzamt: string;
    bundesland: Bundesland | null;
    betriebsnummer: string;
  };
  /** Alle Abrechnungen der Kalenderjahre, die das Jahr berühren; daraus werden die Zähler gebildet */
  abrechnungen: readonly DlsAbrechnung[];
  /** Unterbrechungen mit Großbuchstaben U je Personalnummer im Jahr (§ 41 Abs. 1 Satz 5 EStG) */
  unterbrechungen: readonly { personalnummer: string; von: string }[];
  eigene: ReadonlyMap<string, EigeneLohnart>;
}

const euro = (cent: Cents | undefined) => (cent ?? 0) / 100;
const jaNein = (wert: boolean) => (wert ? "ja" : "nein");

function stammsatz(a: DlsAbrechnung, ag: DlsLohn["arbeitgeber"]): DlsWerte {
  const { person: p, stammdaten: s } = a;
  const erste = p.beschaeftigungen[0]!;
  const letzte = p.beschaeftigungen.length > 1 ? p.beschaeftigungen.at(-1) : undefined;
  const gesetzlich = s.art === "beschaeftigt" && s.kv.art === "gesetzlich" ? s.kv : null;
  return {
    ID_Nr: p.steuerId,
    AN_Vorname: p.vorname,
    AN_Nachname: p.nachname,
    AN_Geb_Name: p.geburtsname,
    AN_Titel: p.titel,
    AN_Strasse_Nr_HW: p.strasse,
    AN_PLZ_HW: p.plz,
    AN_Ort_HW: p.ort,
    Geb_Dat: p.geburtsdatum,
    Eintritt: erste.eintritt,
    Austritt: erste.austritt,
    Eintritt_L: letzte?.eintritt,
    Austritt_L: letzte?.austritt,
    EKM_FWA: s.dienstwagen?.entfernungKm,
    St_Kl: s.steuerklasse,
    AN_Konf: s.konfession,
    KFB: s.kinderfreibetraege / 1000,
    Stpfl: "ub",
    DBA: "nein",
    ATE: "nein",
    Grenzg: "nein",
    JFB: euro(s.freibetragJahr),
    MFB: euro(s.freibetrag),
    HZB: euro(s.hinzurechnungJahr),
    IBAN: p.iban,
    Gerf_Besch_2vH: jaNein(s.art === "minijob" && s.minijob.pauschsteuer && !s.pauschal && !s.kurzfristig),
    Heuer_KZ: "nein",
    Woech_Arbz: p.wochenstunden === null ? null : p.wochenstunden / 100,
    V_Empf_KZ: "nein",
    StKl_Faktor: s.faktor === 1000 ? null : s.faktor / 1000,
    Werk_AN_Strasse_Nr: ag.strasse,
    Werk_AN_PLZ: ag.plz,
    Werk_AN_Ort: ag.ort,
    // Höherer Anteil der Beschäftigten in Sachsen (§ 58 Abs. 3 SGB XI)
    Zuschl_PV_Ort: jaNein(ag.bundesland === "SN" && a.sv.pv.an > 0),
    Zuschl_PV_Kind: jaNein(s.pflege.kinderlosenzuschlag),
    PV_Kind_Anzahl: s.pflege.kinderUnter25,
    ZB_ges_vH: gesetzlich && gesetzlich.zusatzbeitrag / 100,
    ELSTAM_Abruf: jaNein(p.elstamAbruf !== null),
    ELSTAM_Abruf_Dat: a.jahr >= 2026 ? p.elstamAbruf : null,
  };
}

/** Beträge des Lohnkontos, benannt nach der Schnittstelle; Zeilen der Lohnsteuerbescheinigung wie dort gerechnet */
function kontosatz(a: DlsAbrechnung): Record<string, number> {
  const { stammdaten: s, jahr } = a;
  const erstattet = erstatteteSteuern(a.bestandteile);
  const { p25, p30 } = pauschaleSteuern(a.bestandteile);
  const summe = (gilt: (b: DlsAbrechnung["bestandteile"][number]) => boolean) => a.bestandteile.filter(gilt).reduce((t, b) => t + b.betrag, 0);
  const w = werteAus(
    { jahr, eintritt: "", austritt: null, abrechnungen: [], entwuerfe: [], heute: "" },
    [
      {
        ...a,
        mehrjaehrig: summe((b) => MEHRJAEHRIG.has(b.lohnart)),
        weitere: bescheinigungZeilen(a.bestandteile),
        lohnsteuer: a.lohnsteuer - erstattet.lohnsteuer,
        soli: a.soli - erstattet.soli,
        kirchensteuer: a.kirchensteuer - erstattet.kirchensteuer,
      },
    ],
    { von: "", bis: "" },
  );
  const zwei = a.pauschsteuer > 0 ? a.pauschalBrutto : 0;
  const nach37b = summe((b) => b.pauschal?.satz === 3000);
  const privat = s.kv.art === "privat" ? s.kv : null;
  return {
    St_Brutto: w.bruttoarbeitslohn,
    LSt_nach_JA: w.lohnsteuer,
    SolZ: w.soli,
    KiSt_AN: w.kirchensteuer,
    [jahr >= 2026 ? "AL_mKj_Ent" : "neb_AL_Ent"]: w.mehrjaehrig ?? 0,
    LoEL: w.weitere?.[15] ?? 0,
    stfr_AGL_FWA: w.weitere?.[17] ?? 0,
    p_AGL_FWA: w.weitere?.[18] ?? 0,
    stfr_VerpflZ_AuswT: w.weitere?.[20] ?? 0,
    stfr_AGL_dHH: w.weitere?.[21] ?? 0,
    RV_AG_ges: w.rvArbeitgeber,
    RV_AN_ges: w.rvArbeitnehmer,
    gKV_AG: w.zuschussGkv ?? 0,
    pKV_AG: w.zuschussPkv ?? 0,
    gPV_AG: w.zuschussPv ?? 0,
    KV_AN: w.kvArbeitnehmer,
    PV_AN: w.pvArbeitnehmer,
    AV_AN: w.avArbeitnehmer,
    ...(jahr <= 2025 ? { priv_KV_PV: w.pkvBasis?.jahr ?? 0 } : {}),
    BMG_p_St: summe((b) => b.pauschal !== undefined || b.pauschalBesteuert) - nach37b - zwei,
    P_LSt: p25.lohnsteuer,
    P_SolZ: p25.soli + p30.soli,
    P_KiSt: p25.kirchensteuer + p30.kirchensteuer,
    BMG_p_St37b: nach37b,
    P_LSt_37b: p30.lohnsteuer,
    BMG_Knapp: zwei,
    P_LSt_Knapp: a.pauschsteuer,
    LSt_vor_JA: a.lohnsteuer,
    Ausz_Betr: a.auszahlung,
    // Mitteilung nach § 39 Abs. 4 Nr. 4 Buchst. a und b EStG
    ...(jahr >= 2026 && privat
      ? { priv_KV_PV_Pflicht: (privat.beitragKv ?? 0) + (privat.beitragPv ?? 0) || privat.basisbeitrag, priv_KV_PV_Basis: privat.basisbeitrag }
      : {}),
    // Wird wie die Beträge durch 100 geteilt
    St_Tage: a.steuertage * 100,
  };
}

/** Abrechnung eines Monats in ihrer Fassung: die erste, eine spätere mit ihrem Vorgänger oder ein Storno ohne neue Abrechnung */
interface Fassung {
  neu: DlsAbrechnung | null;
  vorher: DlsAbrechnung | null;
  /** Aus welcher der Zeitraum, die Person und der Änderungszähler kommen */
  bezug: DlsAbrechnung;
  zaehler: number;
  datum: string;
}

const monatsschluessel = (a: DlsAbrechnung) => `${a.person.personalnummer}|${a.jahr}|${a.monat}`;
const gruppen = <T>(liste: readonly T[], schluessel: (t: T) => string): T[][] => [
  ...liste.reduce((m, t) => m.set(schluessel(t), [...(m.get(schluessel(t)) ?? []), t]), new Map<string, T[]>()).values(),
];

function fassungen(abrechnungen: readonly DlsAbrechnung[]): Fassung[] {
  return gruppen(abrechnungen, monatsschluessel).flatMap((monat) => {
    const liste = monat.toSorted((a, b) => a.festgeschrieben.localeCompare(b.festgeschrieben));
    const letzte = liste.at(-1)!;
    const alle = liste.map((neu, i): Fassung => ({ neu, vorher: liste[i - 1] ?? null, bezug: neu, zaehler: i + 1, datum: neu.zahltag }));
    return letzte.storniert ? [...alle, { neu: null, vorher: letzte, bezug: letzte, zaehler: liste.length + 1, datum: letzte.storniert }] : alle;
  });
}

/** Änderungszähler je Abrechnung: steigt, wenn sich ein Stammsatz gegenüber dem zuletzt verarbeiteten desselben Jahres ändert */
function aenderungszaehler(abrechnungen: readonly DlsAbrechnung[], satz: (a: DlsAbrechnung) => DlsWerte): Map<DlsAbrechnung, number> {
  const jeJahr = gruppen(abrechnungen, (a) => `${a.person.personalnummer}|${a.jahr}`);
  return new Map(
    jeJahr.flatMap((liste) =>
      liste
        .toSorted((a, b) => a.festgeschrieben.localeCompare(b.festgeschrieben) || a.monat - b.monat)
        .reduce<{ a: DlsAbrechnung; text: string; zahl: number }[]>((alle, a) => {
          const text = JSON.stringify(satz(a));
          const davor = alle.at(-1);
          alle.push({ a, text, zahl: davor ? davor.zahl + (davor.text === text ? 0 : 1) : 1 });
          return alle;
        }, [])
        .map(({ a, zahl }) => [a, zahl] as const),
    ),
  );
}

const zeitraum = ({ jahr, monat, anmeldung }: DlsAbrechnung): DlsWerte => ({
  Abr_Jahr: jahr,
  Abr_Mon: monat,
  Anm_Jahr: anmeldung.year,
  Anm_Ztr: anmeldung.zeitraum,
});

/** Unterschied einer Lohnart; ändern sich Menge und Satz, sind es zwei Buchungen (Fragen und Antworten 2027.1, Nr. 18) */
function lohnartUnterschied(alt: DlsLohnartBetrag | undefined, neu: DlsLohnartBetrag | undefined): DlsWerte[] {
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

/** Die sieben Dateien eines Kalenderjahres */
export function dlsLohn(d: DlsLohn): { datei: DlsLohnDatei; csv: string }[] {
  const { jahr, arbeitgeber: ag, software } = d;
  const satz = (a: DlsAbrechnung) => stammsatz(a, ag);
  const zaehler = aenderungszaehler(d.abrechnungen, satz);
  const imJahr = fassungen(d.abrechnungen)
    .filter((f) => f.bezug.jahr === jahr || f.bezug.anmeldung.year === jahr || f.datum.startsWith(`${jahr}-`))
    .toSorted(
      (a, b) =>
        Number(a.bezug.person.personalnummer) - Number(b.bezug.person.personalnummer) ||
        a.bezug.jahr - b.bezug.jahr ||
        a.bezug.monat - b.bezug.monat ||
        a.zaehler - b.zaehler,
    );
  const kopf = (f: Fassung): DlsWerte => ({
    ...zeitraum(f.bezug),
    Zahl_Datum: f.datum,
    Aend_Zahl: zaehler.get(f.bezug),
    Abr_Zahl: f.zaehler,
    Pers_Nr: f.bezug.person.personalnummer,
    ID_Nr: f.bezug.person.steuerId,
  });
  const lohnarten = (a: DlsAbrechnung | null) => (a ? dlsLohnarten(a, d.eigene) : new Map<string, DlsLohnartBetrag>());
  const buchungen = imJahr.flatMap((f) => {
    const [alt, neu] = [lohnarten(f.vorher), lohnarten(f.neu)];
    return [...new Set([...neu.keys(), ...alt.keys()])].flatMap((nummer) => {
      const z = (neu.get(nummer) ?? alt.get(nummer))!;
      return lohnartUnterschied(alt.get(nummer), neu.get(nummer)).map((werte) => ({
        art: z.art,
        werte: {
          ...kopf(f),
          LA_Nr: nummer,
          LA_Bez: z.art.werte["LA_Bez"],
          St_Schl: z.schluessel,
          ...werte,
          PSt_Satz: z.satz === null ? null : z.satz / 100,
        },
      }));
    });
  });
  const arten = [...new Map(buchungen.map(({ art }) => [art.nummer, art] as [string, DlsLohnart])).values()];

  /** Unterbrechungen zählen in der Abrechnung des Monats, in dem sie beginnen, sonst in der nächsten oder letzten des Jahres */
  const unterbrechungen = d.unterbrechungen.map((u) => {
    const eigene = imJahr.filter((f) => f.zaehler === 1 && f.bezug.jahr === jahr && f.bezug.person.personalnummer === u.personalnummer);
    return eigene.find((f) => f.bezug.monat >= Number(u.von.slice(5, 7))) ?? eigene.at(-1);
  });
  const konten = imJahr.map((f): DlsWerte => {
    const [alt, neu] = [f.vorher ? kontosatz(f.vorher) : {}, f.neu ? kontosatz(f.neu) : {}];
    const namen = [...new Set([...Object.keys(neu), ...Object.keys(alt)])];
    const anzahl = unterbrechungen.filter((u) => u === f).length;
    return {
      ...kopf(f),
      ...(anzahl > 0 ? { Anz_U: String(anzahl) } : {}),
      ...Object.fromEntries(namen.map((name) => [name, ((neu[name] ?? 0) - (alt[name] ?? 0)) / 100])),
    };
  });

  const stamm = imJahr.flatMap((f): DlsWerte[] =>
    f.neu ? [{ ...zeitraum(f.neu), Aend_Zahl: zaehler.get(f.neu), Pers_Nr: f.neu.person.personalnummer, ...satz(f.neu) }] : [],
  );
  const sv = gruppen(
    imJahr.flatMap((f) => (f.neu ? [f.neu] : [])),
    monatsschluessel,
  ).map((monat): DlsWerte => {
    const a = monat.at(-1)!;
    const p = a.person;
    return {
      ...zeitraum(a),
      Pers_Nr: p.personalnummer,
      ID_Nr: p.steuerId,
      SV_Nr: p.svNummer,
      PGRS: p.personengruppe,
      BGRS: p.beitragsgruppen,
      TaetS: p.taetigkeitsschluessel,
      Kassenbez: p.krankenkasse,
      Betr_Nr_KK: p.krankenkasseBetriebsnummer,
      Betr_Nr_AG: ag.betriebsnummer,
      // Nur der dreistellige Schlüssel des Statistischen Bundesamts; Freitext gehört nicht in das Feld
      StaatAngSchl: /^\d{3}$/.test(p.staatsangehoerigkeit) ? p.staatsangehoerigkeit : "",
    };
  });

  const zeilen: Record<DlsLohnDatei, DlsWerte[]> = {
    Programminfo: [{ Softwarehersteller: software.hersteller, Softwarebezeichnung: software.name, Version: software.version, DLS_Version: DLS_LOHN_VERSION }],
    Arbeitgeberstammdaten: [
      {
        AG_ST_Nr: ag.steuernummer,
        AG_Name: ag.name,
        AG_Strasse_Nr: ag.strasse,
        AG_Plz: ag.plz,
        AG_Ort: ag.ort,
        Betr_FA_Name: ag.finanzamt,
        BUFA_Nr_BFA: /^\d{13}$/.test(ag.steuernummer) ? ag.steuernummer.slice(0, 4) : "",
      },
    ],
    Arbeitnehmerstammdaten: [...new Map(stamm.map((w) => [[w["Pers_Nr"], w["Abr_Jahr"], w["Abr_Mon"], w["Aend_Zahl"]].join("|"), w])).values()],
    Lohnartenstammdaten: arten
      .toSorted((a, b) => a.nummer.localeCompare(b.nummer))
      .map(({ werte }) => ({ LA_Beginn: `${jahr}-01-01`, LA_Ende: `${jahr}-12-31`, ...werte })),
    Lohnartenabrechnungsdaten: buchungen.map((b) => b.werte),
    Lohnkontendaten: konten,
    Sozialversicherungsdaten: sv,
  };
  return DLS_LOHN_DATEIEN.map((datei) => ({ datei, csv: dlsCsv(dlsLohnFelder(datei), zeilen[datei]) }));
}
