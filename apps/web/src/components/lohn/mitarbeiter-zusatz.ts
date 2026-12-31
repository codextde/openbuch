import {
  beitragsgruppen,
  currentMonth,
  dienstwagenSachbezug,
  formatDecimal,
  formatEuro,
  formatHundredths,
  germanDay,
  gruppeNebenAnderen,
  type Mehrfach,
  mitFahrraedern,
  mitVorsorge,
  mitVwl,
  personengruppe,
  monatsgrenzen,
  regelmaessigesEntgelt,
  type Schluesselangaben,
  sozialversicherungJahr,
  svBeschaeftigtJahr,
  type Versicherung,
} from "@haben/core";
import type { Kind, LohnZusatz, PersonAngaben } from "../../server/db/openbuch/lohn.ts";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { MitarbeiterWerte } from "../mitarbeiter-pruefung.ts";
import { type FahrradFeld, fahrraederPruefen, wagenMonatswert } from "./fahrzeuge.ts";
import { type VertragFeld, vertraegeLesen, vertraegePruefen } from "./vertraege.ts";
import { mehrfachEinordnung, type SonderfallFeld, sonderfallLesen, sonderfallPruefen, versicherungJetzt } from "./sonderfaelle.ts";

/*
 * Felder des Mitarbeiterformulars, die es in Habens Tabelle nicht gibt: Werte, Texte und Prüfung neben
 * mitarbeiter-pruefung.ts. Die Grenzen sind die von `lohnZusatzFelder` (server/modules/lohn/lohndaten.ts).
 */

export const WOCHENTAGE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] as const;
type Tag = `tag${0 | 1 | 2 | 3 | 4 | 5 | 6}`;

export const NEUER_ZUSATZ: LohnZusatz = {
  kvFreiwillig: false,
  pkvBeitragKv: 0,
  pkvBeitragPv: 0,
  freibetrag: 0,
  hinzurechnung: 0,
  freibetragJahr: 0,
  hinzurechnungJahr: 0,
  ohneSteuerId: "",
  sonderzahlungen: 0,
  uebergangsbereich: true,
  stundenlohn: null,
  arbeitszeit: [],
  arbeitetFeiertags: false,
  urlaubstage: null,
  schluesselNotiz: "",
  gruppe: "",
  kurzfristig: { berufsmaessig: "", landwirtschaft: false, sofort: false },
  pauschal: 0,
  pauschsteuerSelbst: false,
  rente: { art: "", verzichtAb: null },
  versorgungswerk: null,
  aktivrenteBestaetigt: false,
  fahrraeder: [],
  vorsorge: [],
  vwl: [],
  kostenstelle: "",
};

export const LEERE_ANGABEN: PersonAngaben = {
  geschlecht: "",
  titel: "",
  namenszusatz: "",
  geburtsname: "",
  geburtsort: "",
  geburtsland: "",
  staatsangehoerigkeit: "",
  familienstand: "",
  elternteil: false,
  kinder: [],
  austrittsgrund: "",
  vorherigeBeschaeftigungId: null,
  weitere: [],
  rvAntragAm: null,
  rvAufhebungAm: null,
};

export const NEUES_KIND: Kind = { vorname: "", geburtsdatum: "", nachweisAm: null, digital: false };

export type ZusatzTexte = Record<
  "pkvBeitragKv" | "pkvBeitragPv" | "freibetrag" | "hinzurechnung" | "sonderzahlungen" | "stundenlohn" | "urlaubstage" | Tag,
  string
>;
export type ZusatzFeld = keyof ZusatzTexte | "schluesselNotiz" | `kind${number}` | `nachweis${number}` | SonderfallFeld | FahrradFeld | VertragFeld;

const tagSchluessel = WOCHENTAGE.map((_, i) => `tag${i}` as Tag);
/** 800 → „8“, 750 → „7,5“ */
const stundenText = (n: number) =>
  n === 0
    ? ""
    : formatHundredths(n)
        .replace(/,00$/, "")
        .replace(/(,\d)0$/, "$1");

export function zusatzTexte(w: LohnZusatz): ZusatzTexte {
  const betrag = (n: number) => (n === 0 ? "" : formatDecimal(n));
  return {
    pkvBeitragKv: betrag(w.pkvBeitragKv),
    pkvBeitragPv: betrag(w.pkvBeitragPv),
    freibetrag: betrag(w.freibetrag),
    hinzurechnung: betrag(w.hinzurechnung),
    sonderzahlungen: betrag(w.sonderzahlungen),
    stundenlohn: betrag(w.stundenlohn ?? 0),
    urlaubstage: w.urlaubstage === null ? "" : (w.urlaubstage / 10).toLocaleString("de-DE"),
    ...(Object.fromEntries(tagSchluessel.map((k, i) => [k, stundenText(w.arbeitszeit[i] ?? 0)])) as Record<Tag, string>),
  };
}

/** Stunden eines Tages in Hundertsteln; null, wenn es keine Zahl von 0 bis 24 ist */
function stunden(text: string): number | null {
  if (text.trim() === "") return 0;
  const m = /^(\d{1,2})(?:,(\d{1,2}))?$/.exec(text.trim());
  const n = m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
  return n !== null && n <= 2400 ? n : null;
}

/** Wochenstunden in Hundertsteln */
export const wochenstunden = (arbeitszeit: readonly number[]): number => arbeitszeit.reduce((s, n) => s + n, 0);

type BetragLesen = (text: string, bisher: number) => { wert: number; fehler: string | null };

/** Werte und Meldungen der Zusatzfelder; ein Betrag wird gelesen wie die übrigen Beträge des Formulars */
export function zusatzLesen(w: MitarbeiterWerte, t: ZusatzTexte, betragLesen: BetragLesen): { werte: LohnZusatz; fehler: FieldErrors<ZusatzFeld> } {
  const privat = w.krankenversicherung === "privat" && w.art === "beschaeftigt";
  const betrag = (key: "pkvBeitragKv" | "pkvBeitragPv" | "freibetrag" | "hinzurechnung" | "sonderzahlungen", sichtbar = true) => {
    const g = betragLesen(t[key], w[key]);
    return sichtbar ? g : { wert: w[key], fehler: null };
  };
  const betraege = {
    pkvBeitragKv: betrag("pkvBeitragKv", privat),
    pkvBeitragPv: betrag("pkvBeitragPv", privat),
    freibetrag: betrag("freibetrag"),
    hinzurechnung: betrag("hinzurechnung"),
    sonderzahlungen: betrag("sonderzahlungen", w.art !== "ggf"),
  };
  const tage = tagSchluessel.map((k) => stunden(t[k]));
  const stundenlohn = w.stundenlohn === null ? { wert: null, fehler: null } : betragLesen(t.stundenlohn, w.stundenlohn);
  const urlaub = /^(\d{1,3})(?:,([05]))?$/.exec(t.urlaubstage.trim());
  const urlaubstage = urlaub ? Number(urlaub[1]) * 10 + Number(urlaub[2] ?? 0) : null;
  const fehler: Partial<FieldErrors<ZusatzFeld>> = {
    ...Object.fromEntries(Object.entries(betraege).map(([k, g]) => [k, g.fehler])),
    ...Object.fromEntries(tagSchluessel.map((k, i) => [k, tage[i] === null ? "Trag Stunden von 0 bis 24 ein, etwa 7,5." : null])),
    stundenlohn: stundenlohn.fehler ?? (stundenlohn.wert === 0 ? "Trag den Lohn je Stunde ein, etwa 14,50." : null),
    urlaubstage: t.urlaubstage.trim() === "" || urlaubstage !== null ? null : "Trag die Tage ein, etwa 28 oder 27,5.",
    schluesselNotiz: eigeneSchluessel(w) && !w.schluesselNotiz.trim() ? "Schreib dazu, warum andere Schlüssel gelten." : null,
  };
  for (const [i, k] of (w.angaben?.kinder ?? []).entries()) {
    fehler[`kind${i}`] = !k.geburtsdatum ? "Wähle das Geburtsdatum." : k.geburtsdatum > germanDay(new Date()) ? "Das Geburtsdatum liegt in der Zukunft." : null;
    fehler[`nachweis${i}`] = k.nachweisAm && k.nachweisAm < k.geburtsdatum ? "Der Nachweis liegt vor der Geburt." : null;
  }
  Object.assign(fehler, sonderfallPruefen(w), fahrraederPruefen(w.fahrraeder), vertraegePruefen(w));
  const zeit = tage.map((n) => n ?? 0);
  if (w.stundenlohn !== null && !tage.includes(null) && wochenstunden(zeit) === 0) {
    fehler.tag0 = "Trag die vereinbarte Arbeitszeit ein. Aus ihr folgt der übliche Monatslohn, nach dem sich Minijob und Midijob richten.";
  }
  return {
    werte: {
      kvFreiwillig: w.kvFreiwillig,
      uebergangsbereich: w.uebergangsbereich,
      arbeitetFeiertags: w.arbeitetFeiertags,
      ...(Object.fromEntries(Object.entries(betraege).map(([k, g]) => [k, g.wert])) as Pick<LohnZusatz, keyof typeof betraege>),
      // Die Jahresbeträge kommen mit den ELStAM (Lohn › Steuermerkmale)
      freibetragJahr: betraege.freibetrag.wert > 0 ? w.freibetragJahr : 0,
      hinzurechnungJahr: betraege.hinzurechnung.wert > 0 ? w.hinzurechnungJahr : 0,
      ohneSteuerId: w.steuerId.trim() === "" ? w.ohneSteuerId : "",
      stundenlohn: stundenlohn.wert,
      arbeitszeit: zeit.some((n) => n > 0) ? zeit : [],
      urlaubstage,
      // Ohne Abweichung braucht es keine Begründung
      schluesselNotiz: eigeneSchluessel(w) ? w.schluesselNotiz.trim() : "",
      ...sonderfallLesen(w),
      fahrraeder: w.fahrraeder,
      ...vertraegeLesen(w),
      kostenstelle: w.kostenstelle,
    },
    fehler: fehler as FieldErrors<ZusatzFeld>,
  };
}

const ABWEICHUNG = {
  kv: { voll: null, ermaessigt: "ermäßigter Beitrag zur Krankenversicherung", frei: "frei in Kranken- und Pflegeversicherung" },
  rv: {
    voll: null,
    arbeitgeber: "zur Rentenversicherung zahlt nur der Betrieb",
    befreit: "für ein Versorgungswerk von der Rentenversicherung befreit",
    frei: "frei in der Rentenversicherung",
  },
  av: { voll: null, arbeitgeber: "zur Arbeitslosenversicherung zahlt nur der Betrieb", frei: "frei in der Arbeitslosenversicherung" },
} as const;

/** Schlüssel bei besonderen Beschäftigungen, Rente und Versorgungswerk, wie sie auch die Abrechnung festhält */
function besondereSchluessel(
  w: Pick<MitarbeiterWerte, "art" | "monatsgehalt" | "krankenversicherung" | "kvFreiwillig">,
  v: Versicherung,
  mehrfach: Mehrfach | null,
) {
  const privat = w.krankenversicherung === "privat";
  const angaben: Schluesselangaben = {
    ...{ art: w.art, monatsgehalt: w.monatsgehalt, versicherung: v, minijob: { rvBefreit: false, pauschsteuer: false } },
    kv: privat ? { art: "privat", basisbeitrag: 0, arbeitgeberzuschuss: 0 } : { art: "gesetzlich", zusatzbeitrag: 0, freiwillig: w.kvFreiwillig },
    ...(mehrfach ? { mehrfach } : {}),
  };
  const anders = [privat && v.kv !== "frei" && "privat krankenversichert", ABWEICHUNG.kv[v.kv], ABWEICHUNG.rv[v.rv], ABWEICHUNG.av[v.av]].filter(Boolean);
  const schluessel = personengruppe(angaben)!;
  const grund =
    schluessel === "121" ? "der Betrieb trägt die Beiträge bis 325 € im Monat allein" : anders.join(", ") || "in allen Zweigen versicherungspflichtig";
  return { personengruppe: schluessel, beitragsgruppen: beitragsgruppen(angaben)!, grund };
}

/** Schlüssel, mit denen gerechnet wird, und in Worten warum; null ohne Sozialversicherung */
export function abgeleiteteSchluessel(
  w: Pick<
    MitarbeiterWerte,
    "art" | "gruppe" | "monatsgehalt" | "krankenversicherung" | "kvFreiwillig" | "rvBefreit" | "rente" | "versorgungswerk" | "geburtsdatum" | "eintritt"
  >,
  mehrfach: Mehrfach | null = null,
): { personengruppe: string; beitragsgruppen: string; grund: string } | null {
  if (w.art === "ggf") return null;
  const gesetzlich = w.krankenversicherung === "gesetzlich";
  if (w.gruppe === "kurzfristig") {
    return { personengruppe: "110", beitragsgruppen: "0000", grund: "kurzfristig, in allen Zweigen versicherungsfrei" };
  }
  const v = versicherungJetzt(w);
  if (w.art === "minijob") {
    const rente = w.rvBefreit ? "von der Rentenversicherung befreit" : v ? "frei in der Rentenversicherung" : "mit Rentenversicherung";
    return {
      personengruppe: "109",
      beitragsgruppen: `${gesetzlich ? 6 : 0}${w.rvBefreit || v ? 5 : 1}00`,
      grund: `Minijob, ${gesetzlich ? "gesetzlich" : "privat"} krankenversichert, ${rente}`,
    };
  }
  if (v) return besondereSchluessel(w, v, mehrfach);
  if (mehrfach?.ohneAv) {
    return {
      personengruppe: "101",
      beitragsgruppen: gesetzlich ? "1101" : "0100",
      grund: "weiterer Minijob neben der Hauptbeschäftigung, ohne Arbeitslosenversicherung",
    };
  }
  if (!gesetzlich) return { personengruppe: "101", beitragsgruppen: "0110", grund: "privat krankenversichert, sonst versicherungspflichtig" };
  return w.kvFreiwillig
    ? { personengruppe: "101", beitragsgruppen: "9111", grund: "freiwillig in der gesetzlichen Krankenversicherung" }
    : { personengruppe: "101", beitragsgruppen: "1111", grund: "in allen Zweigen versicherungspflichtig" };
}

/** Vollständige eigene Schlüssel, die von den abgeleiteten abweichen */
export function eigeneSchluessel(w: MitarbeiterWerte): boolean {
  const abgeleitet = abgeleiteteSchluessel(w);
  if (!abgeleitet) return false;
  const weicht = (wert: string, soll: string) => wert.trim().length === soll.length && wert.trim() !== soll;
  return weicht(w.personengruppe, abgeleitet.personengruppe) || weicht(w.beitragsgruppen, abgeleitet.beitragsgruppen);
}

export interface Einordnung {
  ton: "info" | "warn";
  text: string;
  /** Der Übergangsbereich gilt oder ließe sich abwählen */
  uebergangsbereich: boolean;
}

/** Monatlicher Sachbezug des Dienstwagens, soweit die Abrechnung ihn rechnet */
function wagenImMonat({ art, dienstwagen: d }: Pick<MitarbeiterWerte, "art" | "dienstwagen">): number {
  if (art !== "beschaeftigt" || !d) return 0;
  if (d.zusatz) return wagenMonatswert(d);
  const { privat, fahrten } = dienstwagenSachbezug(d);
  return privat + fahrten;
}

/**
 * Was das regelmäßige Entgelt mit Dienstwagen und vertraglichen Sonderzahlungen bedeutet: Minijob, Übergangsbereich oder
 * darüber (§ 8 Abs. 1 und § 20 Abs. 2 SGB IV). Die Grenzen sind die des Jahres, für die späteren fehlen noch Werte.
 */
export function einordnung(
  w: Pick<MitarbeiterWerte, "art" | "gruppe" | "monatsgehalt" | "sonderzahlungen" | "dienstwagen"> &
    Partial<Pick<MitarbeiterWerte, "fahrraeder" | "vorsorge" | "vwl">>,
  jahr: number,
  mehrfach: Mehrfach | null = null,
): Einordnung | null {
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  const oben = svBeschaeftigtJahr(jahr)?.werte.uebergangsbereichBis;
  if (w.art === "ggf" || w.gruppe === "kurzfristig" || w.monatsgehalt <= 0 || grenze === undefined || oben === undefined) return null;
  // In der Ausbildung gibt es weder Minijob noch Übergangsbereich (§ 20 Abs. 2a Satz 9 SGB IV)
  if (gruppeNebenAnderen(w.gruppe).ausbildung)
    return mehrfach?.nichtRechenbar ? { ton: "warn", uebergangsbereich: false, text: mehrfach.nichtRechenbar } : null;
  if (mehrfach) return mehrfachEinordnung(w, mehrfach, { grenze, oben });
  const wagen = wagenImMonat(w);
  const { month } = currentMonth();
  const rad = mitFahrraedern(undefined, w.fahrraeder, monatsgrenzen(jahr, month))?.monatlich ?? 0;
  const vorsorge = mitVwl(mitVorsorge(undefined, w.vorsorge, jahr, month), w.vwl, jahr, month)?.monatlich ?? 0;
  const regelmaessig = regelmaessigesEntgelt(w) + wagen + rad + vorsorge;
  const mit = [wagen > 0 && "Dienstwagen", rad !== 0 && "Fahrrad", vorsorge !== 0 && "Vorsorge", w.sonderzahlungen > 0 && "Sonderzahlungen"]
    .filter(Boolean)
    .join(" und ");
  const betrag = `${formatEuro(regelmaessig)} im Monat${mit && ` mit ${mit}`}`;
  if (w.art === "minijob") {
    if (regelmaessig <= grenze) return null;
    return {
      ton: "warn",
      uebergangsbereich: false,
      text: `${betrag} sind mehr als ein Minijob erlaubt (${jahr} höchstens ${formatEuro(grenze)}). Wähle „Sozialversicherungspflichtig beschäftigt“.`,
    };
  }
  if (regelmaessig <= grenze)
    return { ton: "warn", uebergangsbereich: false, text: `${betrag} sind höchstens ein Minijob (${jahr} bis ${formatEuro(grenze)}). Wähle „Minijob“.` };
  if (regelmaessig <= oben)
    return {
      ton: "info",
      uebergangsbereich: true,
      text: `${betrag} liegen im Übergangsbereich bis ${formatEuro(oben)} (Midijob): Der Anteil der Beschäftigten ist kleiner. Wiederkehrende Bezüge zählen dazu.`,
    };
  return null;
}
