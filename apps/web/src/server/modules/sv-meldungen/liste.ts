import {
  type AbgegebenerMonat,
  type Beitragsnachweis,
  beitragsnachweis,
  BETRIEBSDATEN_GEGENSTAND,
  type Betriebsdaten,
  betriebsdatenAbschnitte,
  type DeuevMeldung,
  type Einzugsstelle,
  einzugsstelle,
  kalenderjahr,
  lohnnachweise,
  maerzklauselTeile,
  meldungen,
  monatsgrenzen,
  monatsname,
  type SvPerson,
  unterschiedVormonate,
  type UvAngaben,
  uvTeile,
  uvHoechstbetrag,
  type WeitereEingabe,
  weitereMeldungen,
  type Zeilenbetraege,
  zeilenbetraege,
} from "@haben/core";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import type { SvPortalWert } from "../../db/schema.ts";
import {
  beitragsschaetzung,
  type Beitragsschaetzung,
  type Lohnbetrieb,
  loadLohnbetrieb,
  sofortmeldungPflicht,
  type SvLohnDaten,
  svLohnDaten,
} from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { listAnlaesse, listVerzichte, type SvAnlassZeile, type Verzicht } from "./anlaesse.ts";
import { type LohnEndeZeile, listEnden } from "./enden.ts";
import { asc } from "drizzle-orm";

/*
 * Ausfüllliste für das SV-Meldeportal (docs/lohn-sv.md): je Monat die Beitragsnachweise je Einzugsstelle und je
 * Person die DEÜV-Meldungen, gerechnet in @haben/core aus den festgeschriebenen Abrechnungen und den Stammdaten.
 * Gelesen wird nur; geschrieben werden allein die Vermerke (vermerke.ts).
 */

export interface ListenDaten extends SvLohnDaten {
  steuernummer: string;
  /** Angaben aus Einstellungen › Lohn für die Firmendaten im Portal */
  betrieb: Pick<Lohnbetrieb, "betriebsnummer" | "ansprechpartner" | "telefon">;
  /** Ob die Sofortmeldung Pflicht ist; null, solange der Wirtschaftszweig nicht angegeben ist */
  sofortmeldung: boolean | null;
  /** Je Beitragsnachweis, was zuletzt abgegeben ist; ohne zurückgenommene Vermerke */
  abgegeben: Map<string, Zeilenbetraege>;
  /** Gegenstände mit gültigem Vermerk „abgegeben“ */
  gemeldet: ReadonlySet<string>;
  /** Gegenstände, die bewusst nicht abgegeben werden */
  verzichte: ReadonlyMap<string, Verzicht>;
  anlaesse: SvAnlassZeile[];
  uv: UvAngaben;
  betriebsdaten: Betriebsdaten;
}

export async function listenDaten(q: Db | Tx = db): Promise<ListenDaten> {
  const [lohn, company, betrieb, abgaben, verzichte, anlaesse, enden] = await Promise.all([
    svLohnDaten(q),
    loadCompany(q),
    loadLohnbetrieb(q),
    gueltigeAbgaben(q),
    listVerzichte(q),
    listAnlaesse(q),
    listEnden(q),
  ]);
  // Nach einer Insolvenz gilt die neue Nummer auch für die Betriebsdaten
  const unternehmensnummer = enden.findLast((e) => e.unternehmensnummer !== "")?.unternehmensnummer ?? betrieb.uvUnternehmensnummer;
  return {
    ...lohn,
    ...abgaben,
    verzichte,
    anlaesse,
    steuernummer: company.steuernummer,
    betrieb,
    sofortmeldung: sofortmeldungPflicht(betrieb),
    uv: {
      betriebsnummer: betrieb.uvBetriebsnummer,
      unternehmensnummer: betrieb.uvUnternehmensnummer,
      tarifstellen: lohn.tarifstellen,
      hoechstbetrag: (jahr) => uvHoechstbetrag(betrieb.uvBetriebsnummer, jahr, betrieb.uvHoechstbetrag),
      teile: uvTeileJeJahr(lohn, enden, betrieb.uvUnternehmensnummer),
    },
    betriebsdaten: {
      betriebsnummer: betrieb.betriebsnummer,
      name: company.name,
      strasse: company.strasse,
      plz: company.plz,
      ort: company.ort,
      unternehmensnummer,
      ansprechpartner: betrieb.ansprechpartner,
      telefon: betrieb.telefon,
      email: company.email,
    },
  };
}

/** Lohnnachweise je Jahr aus den eingetragenen Enden und den versicherten Monaten danach */
function uvTeileJeJahr(lohn: SvLohnDaten, enden: readonly LohnEndeZeile[], unternehmensnummer: string): NonNullable<UvAngaben["teile"]> {
  const austritt = new Map(lohn.mitarbeiter.map((m) => [m.id, m.person.lohn.austritt]));
  const jahre = new Map(
    [...new Set(lohn.abrechnungen.map((a) => a.jahr))].map((jahr) => [
      jahr,
      uvTeile(
        enden,
        jahr,
        unternehmensnummer,
        lohn.abrechnungen
          .filter((a) => a.jahr === jahr && a.person.lohn.art !== "ggf")
          .map((a) => ({ monat: a.monat, austritt: austritt.get(a.employeeId) ?? null })),
      ),
    ]),
  );
  return (jahr) => jahre.get(jahr) ?? uvTeile(enden, jahr, unternehmensnummer, []);
}

async function gueltigeAbgaben(q: Db | Tx): Promise<Pick<ListenDaten, "abgegeben" | "gemeldet">> {
  const f = schema.svPortalFilings;
  const zeilen = await q
    .select({ id: f.id, art: f.art, gegenstand: f.gegenstand, werte: f.werte, revokesId: f.revokesId })
    .from(f)
    .orderBy(asc(f.createdAt), asc(f.id));
  const zurueckgenommen = new Set(zeilen.map((z) => z.revokesId));
  const gueltig = zeilen.filter((z) => !z.revokesId && !zurueckgenommen.has(z.id));
  return {
    abgegeben: new Map(gueltig.filter((z) => z.art === "beitragsnachweis").map((z) => [z.gegenstand, zeilenbetraege(z.werte)])),
    gemeldet: new Set(gueltig.map((z) => z.gegenstand)),
  };
}

const imMonat = (p: SvPerson, jahr: number, monat: number) => {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  return p.lohn.eintritt <= letzter && (p.lohn.austritt === null || p.lohn.austritt >= erster);
};

const nameVon = (p: SvPerson) => `${p.vorname} ${p.nachname}`;

const nummer = (jahr: number, monat: number) => jahr * 12 + monat - 1;

/** Beschäftigte mit Einzugsstelle im Monat, die hier abgerechnet werden und noch keine festgeschriebene Abrechnung haben */
function nochOffen(d: ListenDaten, jahr: number, monat: number) {
  const abgerechnet = new Set(d.abrechnungen.filter((a) => a.jahr === jahr && a.monat === monat).map((a) => a.employeeId));
  return d.mitarbeiter
    .filter((m) => !m.ohneLohn(jahr, monat) && !abgerechnet.has(m.id))
    .map((m) => ({ id: m.id, person: m.imMonat(jahr, monat) }))
    .filter((m) => einzugsstelle(m.person) && imMonat(m.person, jahr, monat));
}

const bei = (stelle: Einzugsstelle) => (p: SvPerson) => einzugsstelle(p)?.betriebsnummer === stelle.betriebsnummer;

/** Abrechnungen mit der Einzugsstelle, die ihre Beiträge bekommt: Nach der Märzklausel ist das für einen Teil die Kasse vom Dezember */
const jeEinzugsstelle = <T extends ListenDaten["abrechnungen"][number]>(d: ListenDaten, abrechnungen: readonly T[]): T[] =>
  abrechnungen.flatMap((a) => {
    const m = d.mitarbeiter.find((x) => x.id === a.employeeId);
    return m && a.sv.einmalig?.vorjahr ? maerzklauselTeile(a, m.imMonat(a.sv.einmalig.vorjahr, 12)) : [a];
  });

/** Ob für den Monat noch Beiträge an die Einzugsstelle kommen können, bis März auch über die Kasse vom Dezember */
const erwartet = (d: ListenDaten, stelle: Einzugsstelle, jahr: number, monat: number): boolean =>
  nochOffen(d, jahr, monat).some(
    ({ id, person }) => bei(stelle)(person) || (monat <= 3 && d.mitarbeiter.some((m) => m.id === id && bei(stelle)(m.imMonat(jahr - 1, 12)))),
  );

/**
 * Abgegebene Monate einer Einzugsstelle vor dem Monat. Jeder Nachweis enthält schon den Unterschied der Monate davor, der
 * Unterschied steht deshalb erst fest, wenn alle abgerechnet sind; bis dahin nennt `offen` die übrigen.
 */
function vormonate(d: ListenDaten, stelle: Einzugsstelle, jahr: number, monat: number) {
  const alle = [...d.abgegeben].flatMap(([gegenstand, abgegeben]) => {
    const m = /^beitragsnachweis:(\d{4})-(\d{2}):(.*)$/.exec(gegenstand);
    const [j, mo] = [Number(m?.[1]), Number(m?.[2])];
    return m?.[3] === stelle.betriebsnummer && nummer(j, mo) < nummer(jahr, monat) ? [{ jahr: j, monat: mo, abgegeben }] : [];
  });
  const offen = alle.filter((m) => erwartet(d, stelle, m.jahr, m.monat)).sort((a, b) => nummer(a.jahr, a.monat) - nummer(b.jahr, b.monat));
  if (offen.length > 0) return { offen, unterschied: {} };
  const abrechnungen = jeEinzugsstelle(d, d.abrechnungen).filter((a) => bei(stelle)(a.person));
  const monate: AbgegebenerMonat[] = alle.map((m) => ({ ...m, abrechnungen: abrechnungen.filter((a) => a.jahr === m.jahr && a.monat === m.monat) }));
  return { offen, unterschied: unterschiedVormonate(stelle, monate) };
}

/** Kasse, bei der im Vormonat zuletzt jemand versichert war: Ein Unterschied aus dieser Zeit braucht noch einen Nachweis */
function mitRest(d: ListenDaten, jahr: number, monat: number): Einzugsstelle[] {
  const vor = nummer(jahr, monat) - 1;
  const abrechnungen = d.abrechnungen.filter((a) => nummer(a.jahr, a.monat) === vor);
  return jeEinzugsstelle(d, abrechnungen).flatMap((a) => {
    const stelle = einzugsstelle(a.person);
    return stelle && Object.keys(vormonate(d, stelle, jahr, monat).unterschied).length > 0 ? [stelle] : [];
  });
}

/**
 * Beitragsnachweise eines Monats: je Einzugsstelle, bei der eine festgeschriebene Abrechnung oder ein im Monat
 * Beschäftigter mit Sozialversicherung liegt. Wer noch keine festgeschriebene Abrechnung hat, zählt mit den voraussichtlichen
 * Beiträgen aus `schaetzung`; ohne sie steht er als Hinweis daneben. Dazu kommt der Unterschied der abgegebenen Vormonate.
 * Wer abgerechnet ist, zählt nur bei der Einzugsstelle seiner Abrechnung: Nach einem Kassenwechsel zeigen die
 * Stammdaten schon die neue Kasse, die Beiträge des Monats gehen aber an die, mit der gerechnet ist. Monate, in denen die
 * Beschäftigung ruht oder jemand anderes abrechnet, haben hier keinen Beitragsnachweis.
 */
export function beitragsnachweiseImMonat(d: ListenDaten, jahr: number, monat: number, schaetzung: readonly Beitragsschaetzung[] = []): Beitragsnachweis[] {
  const abrechnungen = jeEinzugsstelle(
    d,
    d.abrechnungen.filter((a) => a.jahr === jahr && a.monat === monat),
  );
  const beschaeftigt = nochOffen(d, jahr, monat);
  const geschaetzteAbrechnungen = jeEinzugsstelle(
    d,
    schaetzung.flatMap((s) => (s.abrechnung && beschaeftigt.some((m) => m.id === s.employeeId) ? [{ ...s.abrechnung, employeeId: s.employeeId }] : [])),
  );
  const stellen = new Map<string, Einzugsstelle>();
  for (const stelle of [...[...abrechnungen, ...beschaeftigt, ...geschaetzteAbrechnungen].map((a) => einzugsstelle(a.person)), ...mitRest(d, jahr, monat)]) {
    if (stelle && !stellen.has(stelle.betriebsnummer)) stellen.set(stelle.betriebsnummer, stelle);
  }
  return [...stellen.values()].map((stelle) => {
    const offen = beschaeftigt.filter((m) => bei(stelle)(m.person));
    const geschaetzt = geschaetzteAbrechnungen.filter((a) => bei(stelle)(a.person));
    const mitSchaetzung = new Set(geschaetzt.map((a) => a.employeeId));
    const davor = vormonate(d, stelle, jahr, monat);
    return beitragsnachweis({
      jahr,
      monat,
      einzugsstelle: stelle,
      abrechnungen: abrechnungen.filter((a) => bei(stelle)(a.person)),
      geschaetzt,
      ohneAbrechnung: offen.filter((m) => !mitSchaetzung.has(m.id)).map((m) => nameVon(m.person)),
      vormonate: davor.unterschied,
      offeneVormonate: davor.offen,
      steuernummer: d.steuernummer,
    });
  });
}

/** Beitragsnachweise mit den voraussichtlichen Beiträgen, wie die Seite sie zeigt und ein Vermerk sie festhält */
export const nachweiseMitSchaetzung = async (d: ListenDaten, jahr: number, monat: number, q: Db | Tx = db): Promise<Beitragsnachweis[]> =>
  beitragsnachweiseImMonat(d, jahr, monat, nochOffen(d, jahr, monat).length > 0 ? await beitragsschaetzung(jahr, monat, q) : []);

export const beitragsnachweisTitel = (b: Beitragsnachweis): string =>
  `Beitragsnachweis ${monatsname(b.jahr, b.monat)} · ${b.einzugsstelle.name || b.einzugsstelle.betriebsnummer || "Krankenkasse fehlt"}`;

const ruhtBei = (m: ListenDaten["mitarbeiter"][number]) => (jahr: number, monat: number) => m.ohneLohn(jahr, monat) === "ruhend";

/** Was die Meldungen über eine Person brauchen */
const personEingabe = (d: ListenDaten, m: ListenDaten["mitarbeiter"][number]): WeitereEingabe => ({
  employeeId: m.id,
  person: m.person,
  personImMonat: m.imMonat,
  abrechnungen: d.abrechnungen.filter((a) => a.employeeId === m.id),
  zahltage: d.zahltage,
  steuernummer: d.steuernummer,
  sofortmeldung: d.sofortmeldung,
  ruht: ruhtBei(m),
  anlaesse: d.anlaesse.filter((a) => a.employeeId === m.id),
  gemeldet: (gegenstand) => d.gemeldet.has(gegenstand) || d.verzichte.has(gegenstand),
  uv: d.uv,
  uvZuordnungen: m.uvZuordnungen,
  stunden: m.stunden,
  stundenJahr: m.stundenJahr,
  vortrag: m.vortrag,
});

export const alleEingaben = (d: ListenDaten): WeitereEingabe[] => d.mitarbeiter.map((m) => personEingabe(d, m));

/** Lohnnachweise an die Unfallversicherung bis zum Jahr, einer für den ganzen Betrieb */
export const alleLohnnachweise = (d: ListenDaten, bisJahr: number): DeuevMeldung[] =>
  lohnnachweise(alleEingaben(d), d.uv, d.betrieb.betriebsnummer).filter((n) => kalenderjahr(n.anlass) <= bisJahr);

/**
 * Alle Meldungen bis zum Jahr: die DEÜV-Meldungen je Mitarbeiter mit Sozialversicherung und der Lohnnachweis des Betriebs. Fällt
 * der Anlass in einen Monat, den jemand anderes abrechnet, meldet der auch; ein Jahr, das ganz ruht, hat kein Entgelt zu melden.
 */
export function alleMeldungen(d: ListenDaten, bisJahr: number): (DeuevMeldung & { employeeId: string | null })[] {
  const jePerson = d.mitarbeiter.flatMap((m) => {
    const ruht = ruhtBei(m);
    const ruhtDasJahr = (jahr: number) => Array.from({ length: 12 }, (_, i) => i + 1).every((monat) => !imMonat(m.person, jahr, monat) || ruht(jahr, monat));
    const eingabe = personEingabe(d, m);
    return [...meldungen(eingabe, bisJahr), ...weitereMeldungen(eingabe, bisJahr)]
      .filter((x) => m.ohneLohn(kalenderjahr(x.anlass), Number(x.anlass.slice(5, 7))) !== "extern")
      .filter((x) => x.art !== "jahresmeldung" || !ruhtDasJahr(kalenderjahr(x.anlass)))
      .map((meldung) => ({ ...meldung, employeeId: m.id }));
  });
  return [...jePerson, ...alleLohnnachweise(d, bisJahr).map((n) => ({ ...n, employeeId: null }))];
}

/** Angaben des Betriebs, wie sie die Bundesagentur für Arbeit führt; nur zu melden, wenn sich etwas geändert hat */
export const betriebsdatenListe = (d: ListenDaten) => ({
  gegenstand: BETRIEBSDATEN_GEGENSTAND,
  titel: "Betriebsdaten bei der Bundesagentur für Arbeit",
  formular: "Betriebsdaten › Änderung der Betriebsdaten",
  abschnitte: betriebsdatenAbschnitte(d.betriebsdaten),
});

/** Gesellschafter-Geschäftsführer ohne SV-Pflicht: keine Meldungen, kein Beitragsnachweis */
export const ohneSozialversicherung = (d: ListenDaten): string[] => d.mitarbeiter.filter((m) => !einzugsstelle(m.person)).map((m) => nameVon(m.person));

/** Die Felder flach, wie sie ein Vermerk festhält */
export const werteVon = (e: Pick<Beitragsnachweis, "abschnitte">): SvPortalWert[] =>
  e.abschnitte.flatMap((a) => a.felder.map((f) => ({ abschnitt: a.titel, name: f.name, wert: f.wert })));

/**
 * Erster Monat, für den Haben Fristen nennt: der erste Lohnlauf in Haben, ohne Lohnlauf der laufende Monat. Was davor
 * liegt, hat die bisherige Lohnabrechnung gemeldet.
 */
export function startMonat(d: ListenDaten, heute: string): string {
  const laufend = heute.slice(0, 7);
  return d.ersterLohnlauf && d.ersterLohnlauf < laufend ? d.ersterLohnlauf : laufend;
}
