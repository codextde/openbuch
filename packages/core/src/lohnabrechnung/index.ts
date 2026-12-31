import { lohnkirchensteuer, lohnsteuer, lohnsteuerSonstigerBezug } from "../lohnsteuer/index.ts";
import { istStundenlohn, type Lohnposten, mitFreigrenzen } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { type SvBeitraege, sozialversicherung } from "../sozialversicherung/index.ts";
import { aktivrente, aktivrenteGilt, AKTIVRENTE_JE_MONAT, mitAktivrente } from "../openbuch/lohn-aktivrente.ts";
import { wagenImMonat } from "../openbuch/lohn-dienstwagen.ts";
import { fahrradPosten } from "../openbuch/lohn-fahrrad.ts";
import { jahrNachAustritt, lohnNachAustritt, nachAustrittHinweise, steuerNachAustritt, svNachAustritt } from "../openbuch/lohn-nach-austritt.ts";
import { VERSORGUNGSWERK_ABZUG, versorgungswerkAbzug } from "../openbuch/lohn-versicherung.ts";
import { auslandFehler, begrenzteSteuer, freigestellt, geminderteSteuer, mitFreistellung } from "./ausland.ts";
import { dienstwagenPosten, mitDienstwagen } from "./dienstwagen-bezug.ts";
import { dienstwagenImMonat, sachbezugKfzAus } from "./dienstwagen.ts";
import { type AusgleichMonat, ausgleichZeile, jahresausgleich } from "./jahresausgleich.ts";
import { monatsgrenzen, monatsname } from "./kalender.ts";
import { feiertagslohnKug, feiertagsPosten, kurzarbeitImMonat, kurzlohn } from "./kurzarbeit.ts";
import { pauschalBesteuert } from "./pauschal.ts";
import { beitragspflichtig, nettoposten, postenBestandteile, postenSummen } from "./posten.ts";
import { nichtUnterstuetzt, pruefeBetraege, regelmaessigUeberMinijob } from "./pruefungen.ts";
import { mitPauschalerSteuer, selbstGetragen, sonderfallFehler } from "./sonderfaelle.ts";
import type { Bestandteil, LohnabrechnungEingabe, LohnabrechnungErgebnis, LohnStammdaten, Steuern } from "./typen.ts";
import { fehlzeitHinweis, hinweise, postenHinweise, schwankungHinweis } from "./hinweise.ts";
import { lohnsteuerEingabe } from "./steuereingabe.ts";
import { jahresprognose, svEingabe } from "./sv-eingabe.ts";
import { pfaendungsHinweis, verrechnen } from "./verrechnung.ts";
import { pfaendungenAbziehen, vertragsPosten } from "./vertraege.ts";
import { werteStand } from "./werte-stand.ts";
import { type Abrechnungszeitraum, abrechnungszeitraum, gehaltImZeitraum, tagesfreibetrag } from "./zeitraum.ts";

export { arbeitstageImZeitraum, monatsgrenzen, monatsname } from "./kalender.ts";
export { AUSLAND_ARTEN, type AuslandArt, begrenzteSteuer, FR_LAENDER, freigestellt, type LohnAusland, nichtrueckkehrGrenze } from "./ausland.ts";
export { istKurzarbeit, KURZARBEIT_LOHNART, kurzlohn, ohneKurzarbeitergeld } from "./kurzarbeit.ts";
export { laufenderLohn, nachDemNetto, pauschaleSteuern, steuerfreieBezuege, steuerfreiMitBeitraegen, vorschussWirkung } from "./posten.ts";
export { mehrfachImMonat, type Mehrfach, WEITERE_ARTEN, type WeitereBeschaeftigung } from "./mehrfach.ts";
export {
  type Kurzfristig,
  type KurzfristigeZeit,
  type KurzfristigMonat,
  KURZFRISTIG_GRENZEN,
  kurzfristigeTage,
  kurzfristigPruefung,
  monatsdurchschnitt,
  PAUSCHAL25_GRENZEN,
  zeitmonatsende,
} from "./kurzfristig.ts";
export { eingetrageneStunden } from "./sonderfaelle.ts";
export { pauschalBesteuert } from "./pauschal.ts";
export { BESCHAEFTIGUNGSGRUPPEN, type Beschaeftigungsgruppe, beschaeftigungText, gruppeVon } from "./gruppen.ts";
export { PAUSCHSTEUER_SELBST } from "./sonderfaelle.ts";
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
  OffeneLohnkorrektur,
  RegelmaessigeBezuege,
  Steuern as LohnSteuern,
  TeilmonatMethode,
  Vorjahresstand,
} from "./typen.ts";
export { vorlaeufigText } from "./werte-stand.ts";
export { DIENSTWAGEN_LISTENPREIS_MIN, dienstwagenSachbezug, sachbezugKfzAus } from "./dienstwagen.ts";
export { DIENSTWAGEN_LOHNART, mitDienstwagen } from "./dienstwagen-bezug.ts";
export {
  AUSGLEICH_PFLICHT_AB,
  type AusgleichEingabe,
  type AusgleichErgebnis,
  type AusgleichMonat,
  erstatteteSteuern,
  jahresausgleich,
  JAHRESAUSGLEICH,
  steuernGesamt,
} from "./jahresausgleich.ts";
export { grossbuchstabenU } from "./unterbrechung.ts";
export {
  type Lohnmonat,
  type Lohnumsatz,
  type LohnZahlstaende,
  type LohnZahlstand,
  lohnZahlstaende,
  type Lohnzahlung,
  type LohnzahlungArt,
} from "./zahlstand.ts";
export {
  grossbuchstabenText,
  lohnkonto,
  lohnkontoArt,
  lohnkontoCsv,
  lohnkontoSachbezug,
  type Lohnkonto,
  type LohnkontoMitarbeiter,
  type LohnkontoZeile,
} from "./lohnkonto.ts";

/*
 * Lohnabrechnung eines Monats aus den Stammdaten eines Mitarbeiters. Gerechnet wird nur mit den Rechenkernen
 * `lohnsteuer` (PAP des BMF), `lohnkirchensteuer` und `sozialversicherung`; hier entstehen nur deren Eingaben aus den
 * Stammdaten und die Summen der Abrechnung nach § 1 Abs. 2 der Entgeltbescheinigungsverordnung (EBV,
 * https://www.gesetze-im-internet.de/entgbv/__1.html). Was Haben nicht sicher kann, kommt als Fehlerwert zurück
 * und wird nicht gerechnet (docs/lohn.md, „Was Haben abrechnet“).
 */

type Fehler = Extract<LohnabrechnungErgebnis, { ok: false }>;
const fehler = (grund: Fehler["grund"], meldung: string): Fehler => ({ ok: false, grund, meldung });

/** Der Monat liegt ganz nach dem Austritt */
const istBeendet = ({ jahr, monat, stammdaten: { austritt } }: LohnabrechnungEingabe): boolean =>
  austritt !== null && austritt < monatsgrenzen(jahr, monat).erster;

/** Einmaliges nach dem Austritt, in einem späteren Jahr siehe openbuch/lohn-nach-austritt.ts; laufender Lohn gehört in seinen Monat (§ 23a Abs. 2 SGB IV) */
function nachAustritt(e: LohnabrechnungEingabe): Abrechnungszeitraum | null {
  const { austritt } = e.stammdaten;
  if (austritt === null || !istBeendet(e) || !e.posten?.length) return null;
  return { tage: 0, svTage: 0, lohntage: 0, lohnzeiten: [], teilmonat: false, von: austritt, bis: austritt };
}

function zeitraumDes(e: LohnabrechnungEingabe): Fehler | { z: Abrechnungszeitraum } {
  if (!Number.isInteger(e.jahr) || !Number.isInteger(e.monat) || e.monat < 1 || e.monat > 12) return fehler("ungueltig", "Der Monat ist ungültig.");
  const imMonat = abrechnungszeitraum(e.jahr, e.monat, e.stammdaten.eintritt, e.stammdaten.austritt, e.fehlzeiten);
  // Nach den Freigrenzen: Ein Gutschein bis 50 € ist kein Lohn
  const ohneLaufenden = !mitFreigrenzen(e.posten ?? []).posten.some((p) => p.steuer === "laufend" || p.sv === "laufend");
  // Ein ganzer Monat ohne Lohn: Der Zuschuss zum Mutterschaftsgeld und Einmaliges kommen trotzdem
  if (imMonat && (imMonat.lohnzeiten.length > 0 || (e.posten?.length && ohneLaufenden))) return { z: imMonat };
  if (imMonat) {
    return fehler(
      "ungueltig",
      `Im ${monatsname(e.jahr, e.monat)} gibt es laut den Anlässen im SV-Meldeportal keinen Lohn. ${e.posten?.length ? "Nimm laufende Bezüge für diesen Monat heraus" : "Vermerk den Monat bei der Person unter „Kein Lohn“ als ruhend"}.`,
    );
  }
  const z = nachAustritt(e);
  if (!z) return fehler("ungueltig", `Im ${monatsname(e.jahr, e.monat)} besteht keine Beschäftigung.`);
  if (!ohneLaufenden) {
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
  if (z.lohnzeiten.length === 0) return { entgelt: 0 };
  if (s.stundenlohn !== undefined) {
    // Bei Kurzarbeit kann die ganze Arbeit ausfallen
    if (e.kurzarbeit || e.posten?.some((p) => istStundenlohn(p.lohnart))) return { entgelt: 0 };
    return fehler("ungueltig", `Die Stunden für ${monatsname(e.jahr, e.monat)} fehlen.`);
  }
  if (e.entgelt !== undefined) return { entgelt: e.entgelt };
  const entgelt = gehaltImZeitraum(e, z);
  if (entgelt === null) return fehler("ungueltig", "Für einen Teilmonat nach Arbeitstagen fehlt die Arbeitszeit je Wochentag in den Stammdaten.");
  return { entgelt: e.kurzarbeit ? kurzlohn(entgelt, e.kurzarbeit) : entgelt };
}

const BEZEICHNUNG = { ggf: "Geschäftsführergehalt", minijob: "Lohn Minijob", beschaeftigt: "Gehalt" } as const;

function bestandteil(s: LohnStammdaten, entgelt: Cents): Bestandteil {
  const pauschal = pauschalBesteuert(s);
  return {
    bezeichnung: s.kurzfristig ? "Lohn kurzfristige Beschäftigung" : BEZEICHNUNG[s.art],
    betrag: entgelt,
    laufend: true,
    steuerpflichtig: !pauschal,
    pauschalBesteuert: pauschal,
    svPflichtig: beitragspflichtig(s),
    gesamtbrutto: true,
  };
}

const OHNE_STEUERN: Steuern = { lohnsteuer: 0, soli: 0, kirchensteuer: 0 };

/**
 * Steuern auf den laufenden Arbeitslohn; bei pauschaler Besteuerung keine (die trägt in der Regel der Arbeitgeber). Ein
 * Teilmonat rechnet mit dem Lohn je Kalendertag und der Tagestabelle (R 39b.5 Abs. 2 Satz 4 LStR).
 */
function steuern(e: LohnabrechnungEingabe, entgelt: Cents, zuschuss: Cents, z: Abrechnungszeitraum): Fehler | Steuern {
  const s = e.stammdaten;
  if (pauschalBesteuert(s) || entgelt === 0) return OHNE_STEUERN;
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
 * Dezember auch der Rest des Jahres, selbst wenn die Beschäftigung vorher endet (R 39b.6 Abs. 2 LStR); nach dem Austritt zählt, was `lohnNachAustritt` nennt.
 * Pauschal besteuerter Lohn bleibt außer Ansatz (§ 40a Abs. 5 mit § 40 Abs. 3 Satz 3 EStG).
 */
function steuernEinmalig(e: LohnabrechnungEingabe, betrag: { laufend: Cents; einmalig: Cents; abfindung: Cents }, zuschuss: Cents): Fehler | Steuern {
  const s = e.stammdaten;
  const jahr = e.jahresstand;
  if (!jahr) return OHNE_STEUERN;
  const beendet = istBeendet(e);
  const steuerfrei = aktivrenteGilt(e) ? AKTIVRENTE_JE_MONAT : 0;
  const restmonate = beendet || pauschalBesteuert(s) ? 0 : 12 - e.monat - (e.spaeterFreigestellt ?? 0);
  const lst = lohnsteuerSonstigerBezug(e.jahr, lohnsteuerEingabe(e, betrag.laufend, zuschuss), {
    SONSTB: betrag.einmalig,
    SONSTENT: betrag.abfindung,
    JRE4:
      jahr.arbeitslohn +
      (e.vorarbeitgeber ?? 0) +
      betrag.laufend +
      (beendet ? lohnNachAustritt(e) : 0) +
      restmonate * Math.max(s.monatsgehalt + (e.regelmaessig?.steuerMonatlich ?? 0) - steuerfrei, 0),
    // Nach dem Austritt fehlen Monate dazwischen: Dann gilt der Betrag des Jahres aus den ELStAM (§ 39b Abs. 3 Satz 3 EStG)
    JFREIB: (beendet ? s.freibetragJahr : undefined) ?? jahr.freibetrag + (13 - e.monat) * (s.freibetrag ?? 0),
    JHINZU: (beendet ? s.hinzurechnungJahr : undefined) ?? jahr.hinzurechnung + (13 - e.monat) * (s.hinzurechnung ?? 0),
  });
  if (!lst.ok) return lst;
  return { lohnsteuer: lst.STS, soli: lst.SOLZS, kirchensteuer: s.konfession ? lohnkirchensteuer(lst.BKS, e.bundesland) : 0 };
}

const STUFE = { ggf: "A", minijob: "B", beschaeftigt: "C" } as const;

const steuersumme = (st: Steuern) => st.lohnsteuer + st.soli + st.kirchensteuer;

/** Jahresausgleich in der Abrechnung für Dezember, wenn er gewünscht ist */
function ausgleichDezember(e: LohnabrechnungEingabe, dezember: Omit<AusgleichMonat, "monat" | "stammdaten">) {
  const { stammdaten, jahresausgleich: a } = e;
  if (!a || e.monat !== 12) return { posten: [], betrag: 0, hinweise: [] };
  const monate = [...a.monate, { ...dezember, monat: 12, stammdaten }];
  const r = jahresausgleich({ ...e, eintritt: stammdaten.eintritt, austritt: stammdaten.austritt, unterbrechungen: a.unterbrechungen, monate });
  if (!r.ok) return fehler("ungueltig", `Der Lohnsteuer-Jahresausgleich geht hier nicht: ${r.gruende.join("; ")}. Nimm ihn für diese Person heraus.`);
  return ausgleichZeile(e.jahr, r);
}

/** Steuerpflichtiges und beitragspflichtiges Entgelt des Monats, laufend und einmalig, mit Dienstwagen und den Posten nach ihren Freigrenzen */
function bezuege(e: LohnabrechnungEingabe, z: Abrechnungszeitraum, wagen: readonly Lohnposten[], feiertag: readonly Lohnposten[] = []) {
  const grund = grundlohn(e, z);
  if ("ok" in grund) return grund;
  const raeder = z.tage > 0 ? fahrradPosten(e.stammdaten.fahrraeder, monatsgrenzen(e.jahr, e.monat)) : [];
  const andere = [...wagen, ...raeder, ...(e.posten ?? []), ...feiertag];
  const vertraege = vertragsPosten(e, grund.entgelt, andere, z);
  if (!vertraege.ok) return fehler("ungueltig", vertraege.meldung);
  const { posten, hinweise } = mitFreigrenzen([...andere, ...vertraege.posten]);
  const summen = postenSummen(posten);
  const laufend = grund.entgelt + summen.steuerLaufend;
  const svLaufend = grund.entgelt + summen.svLaufend;
  const ungueltig = pruefeBetraege(e.stammdaten, laufend);
  if (ungueltig) return fehler("ungueltig", `${ungueltig}.`);
  if (laufend === 0 && z.lohnzeiten.length > 0 && !e.kurzarbeit) return fehler("ungueltig", "Das Entgelt des Monats fehlt.");
  if ((summen.steuerEinmalig > 0 || summen.svEinmalig > 0) && !e.jahresstand) return fehler("ungueltig", "Für die Einmalzahlung fehlt der Stand des Jahres.");
  // Der Feiertagslohn in Höhe des Kurzarbeitergeldes hängt am übrigen Lohn
  const kug = feiertag.length === 0 ? feiertagsPosten(e, z, { gezahlt: svLaufend, grundlohn: grund.entgelt, posten }) : [];
  if (kug.length > 0) return bezuege(e, z, wagen, kug);
  return { entgelt: grund.entgelt, posten, hinweise: [...hinweise, ...vertraege.hinweise], summen, laufend, svLaufend };
}

/**
 * Abrechnung eines Monats mit laufendem Entgelt, dem Sachbezug für einen Dienstwagen (dienstwagen.ts) und den Bezügen und
 * Abzügen daneben; ein Teilmonat rechnet anteilig. Die Fälle aus `nichtUnterstuetzt` gibt es nicht; die Rechenkerne lehnen
 * ihre eigenen Fälle selbst ab.
 */
export function lohnabrechnung(eingabe: LohnabrechnungEingabe): LohnabrechnungErgebnis {
  const s = steuerNachAustritt(eingabe.stammdaten, eingabe.jahr, eingabe.monat);
  const zeitraum = zeitraumDes(eingabe);
  if ("ok" in zeitraum) return zeitraum;
  const { z } = zeitraum;
  const wagen = z.tage > 0 ? dienstwagenImMonat(s.dienstwagen, monatsgrenzen(eingabe.jahr, eingabe.monat)) : null;
  const kfz = wagen && wagenImMonat(wagen, eingabe.jahr, eingabe.dienstwagenFahrten ?? null);
  if (kfz && !kfz.ok) return fehler("ungueltig", kfz.meldung);
  const ausStammdaten = wagen !== null || (z.tage > 0 && (s.fahrraeder?.length || s.vorsorge?.length || s.vwl?.length));
  const regelmaessig = ausStammdaten ? mitDienstwagen(eingabe.regelmaessig, s, eingabe.jahr, eingabe.monat, eingabe.dienstwagenFahrten) : eingabe.regelmaessig;
  const e: LohnabrechnungEingabe = { ...eingabe, stammdaten: s, ...(regelmaessig ? { regelmaessig } : {}) };
  const b = bezuege(e, z, kfz && wagen ? dienstwagenPosten(wagen, kfz.monat) : []);
  if ("ok" in b) return b;
  const { summen } = b;
  const offen = nichtUnterstuetzt(e, wagen);
  if (offen) return fehler("nicht-unterstuetzt", offen);
  const sonderfall = sonderfallFehler(e, b.laufend + summen.steuerEinmalig, z);
  if (sonderfall) return fehler("ungueltig", sonderfall);
  const ausland = auslandFehler(s, b.posten);
  if (ausland) return fehler("nicht-unterstuetzt", ausland);
  const kurzarbeit = kurzarbeitImMonat(e, z, { gezahlt: b.svLaufend, grundlohn: b.entgelt, posten: b.posten });
  if (typeof kurzarbeit === "string") return fehler("nicht-unterstuetzt", kurzarbeit);
  const sv = jahrNachAustritt(s.austritt, e.jahr)
    ? svNachAustritt(e, summen.svEinmalig, z)
    : sozialversicherung(
        e.jahr,
        svEingabe(e, b.svLaufend, summen.svEinmalig, z, { fiktiv: kurzarbeit?.fiktiv ?? 0, feiertagslohn: feiertagslohnKug(b.posten) }),
      );
  if (!sv.ok) return sv;
  const keinMinijob = regelmaessigUeberMinijob(e);
  if (keinMinijob) return fehler("ungueltig", keinMinijob);
  const { ok: _, ...gerechnet } = sv;
  const beitraege: SvBeitraege = kurzarbeit ? { ...gerechnet, kurzarbeit: kurzarbeit.ergebnis } : gerechnet;
  const imMonat = b.svLaufend + summen.svEinmalig;
  const schwankung = schwankungHinweis(e.jahr, imMonat, beitraege, e.minijobJahr ? jahresprognose(e, e.minijobJahr, b.svLaufend, summen.svEinmalig) : null);
  const zuschuss = beitraege.zuschuss ? beitraege.zuschuss.kv + beitraege.zuschuss.pv : s.kv.art === "privat" ? s.kv.arbeitgeberzuschuss : 0;
  const ohneSteuer = freigestellt(s);
  const frei = aktivrente(e, { laufend: b.laufend, einmalig: summen.steuerEinmalig - summen.abfindung }, z);
  const steuerLaufend = b.laufend - frei.laufend;
  const st = ohneSteuer ? OHNE_STEUERN : steuern(e, steuerLaufend, zuschuss, z);
  if ("ok" in st) return st;
  // Die Pauschsteuer im Minijob erfasst nur beitragspflichtiges Entgelt, eine Abfindung folgt den ELStAM (R 40a.2 Satz 3 und 4 LStR)
  const nachElstam = ohneSteuer
    ? { laufend: 0, einmalig: 0 }
    : pauschalBesteuert(s)
      ? { laufend: 0, einmalig: summen.abfindung }
      : { laufend: steuerLaufend, einmalig: summen.steuerEinmalig - frei.einmalig };
  const stEinmal = nachElstam.einmalig > 0 ? steuernEinmalig(e, { ...nachElstam, abfindung: summen.abfindung }, zuschuss) : null;
  if (stEinmal && "ok" in stEinmal) return stEinmal;
  const brutto = b.entgelt + summen.brutto;
  const steuerBrutto = nachElstam.laufend + nachElstam.einmalig;
  const ungekuerzt = {
    lohnsteuer: st.lohnsteuer + (stEinmal?.lohnsteuer ?? 0),
    soli: st.soli + (stEinmal?.soli ?? 0),
    kirchensteuer: st.kirchensteuer + (stEinmal?.kirchensteuer ?? 0),
  };
  const summe =
    s.ausland?.art === "schweiz" ? begrenzteSteuer(ungekuerzt, steuerBrutto) : s.ausland?.art === "belgien" ? geminderteSteuer(ungekuerzt) : ungekuerzt;
  const netto = brutto - steuersumme(summe) - beitraege.arbeitnehmer;
  const einmalig = { steuern: stEinmal, vorarbeitgeber: e.vorarbeitgeber, nachAustritt: istBeendet(e) ? lohnNachAustritt(e) : undefined };
  const einzeln = mitFreistellung(
    s,
    mitAktivrente(
      mitPauschalerSteuer(e, [
        ...(b.entgelt > 0 ? [bestandteil(s, b.entgelt)] : []),
        ...postenBestandteile(b.posten, s, e.bundesland, einmalig, e.kirchePauschal === "vereinfacht"),
      ]),
      frei,
    ),
  );
  const anWerk = versorgungswerkAbzug(s.versorgungswerk, beitraege.zuschuss?.rvBeitrag);
  const selbst = [
    ...selbstGetragen(e, beitraege.pauschsteuer, einzeln),
    ...(anWerk ? [{ ...nettoposten(VERSORGUNGSWERK_ABZUG, anWerk.bezeichnung, anWerk.betrag), dritte: anWerk.dritte }] : []),
  ];
  const ausgleich = ausgleichDezember(e, { ...summe, steuerBrutto, zuschuss, bestandteile: einzeln });
  if ("ok" in ausgleich) return ausgleich;
  const ersatz = kurzarbeit?.posten ?? [];
  const nachNetto =
    netto -
    summen.sachbezug +
    summen.netto +
    zuschuss +
    (beitraege.zuschuss?.rv ?? 0) +
    ausgleich.betrag +
    [...selbst, ...ersatz].reduce((n, p) => n + p.betrag, 0);
  const fuerGlaeubiger = { bar: nachNetto - summen.netto, entgelt: b.entgelt, posten: b.posten, wege: kfz ? kfz.monat.wege : 0 };
  const pfaendung = pfaendungenAbziehen(eingabe, fuerGlaeubiger, lohnabrechnung);
  if (!pfaendung.ok) return fehler("ungueltig", pfaendung.meldung);
  const nachPfaendung = nachNetto + pfaendung.posten.reduce((n, p) => n + p.betrag, 0);
  const { auszahlung, posten: verrechnung } = verrechnen(nachPfaendung, e.korrekturen ?? [], e.vorschussOffen ?? 0);
  const svBrutto = s.art === "ggf" ? 0 : imMonat;
  const werte = werteStand(e.jahr, beitraege, { kinderlos: s.pflege.kinderlosenzuschlag, pauschal: pauschalBesteuert(s) });
  const mitStand: SvBeitraege = werte ? { ...beitraege, werte } : beitraege;
  return {
    ok: true,
    stufe: STUFE[s.art],
    gegenpruefen: s.art === "beschaeftigt",
    bestandteile: [...einzeln, ...ersatz, ...selbst, ...ausgleich.posten, ...pfaendung.posten, ...verrechnung],
    brutto,
    steuerBrutto,
    svBrutto,
    pauschalBrutto: ohneSteuer ? 0 : b.laufend + summen.steuerEinmalig - steuerBrutto - frei.laufend - frei.einmalig,
    sachbezugKfz: sachbezugKfzAus(einzeln),
    ...summe,
    sv: mitStand,
    netto,
    auszahlung,
    steuertage: z.teilmonat ? z.tage : z.tage === 0 ? 0 : 30,
    svTage: s.art === "ggf" ? 0 : z.svTage,
    hinweise: [
      ...hinweise(s, mitStand, summen.svEinmalig),
      ...nachAustrittHinweise(e, z),
      ...(kurzarbeit?.hinweise ?? []),
      ...fehlzeitHinweis(z),
      ...schwankung,
      ...frei.hinweise,
      ...b.hinweise,
      ...postenHinweise(b.posten, s, verrechnung, e.kirchePauschal === "vereinfacht"),
      ...ausgleich.hinweise,
      ...pfaendung.hinweise,
      ...pfaendungsHinweis({ netto, sachbezug: summen.sachbezug, auszahlung, ersatz }, verrechnung, e.jahr, e.monat),
    ],
  };
}
