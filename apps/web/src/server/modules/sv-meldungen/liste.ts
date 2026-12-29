import {
  type AbgegebenerMonat,
  type Beitragsnachweis,
  beitragsnachweis,
  type DeuevMeldung,
  type Einzugsstelle,
  einzugsstelle,
  kalenderjahr,
  meldungen,
  monatsgrenzen,
  monatsname,
  type SvPerson,
  unterschiedVormonate,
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
import { asc, eq } from "drizzle-orm";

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
}

export async function listenDaten(q: Db | Tx = db): Promise<ListenDaten> {
  const [lohn, company, betrieb, abgegeben] = await Promise.all([svLohnDaten(q), loadCompany(q), loadLohnbetrieb(q), abgegebeneNachweise(q)]);
  return { ...lohn, steuernummer: company.steuernummer, betrieb, sofortmeldung: sofortmeldungPflicht(betrieb), abgegeben };
}

async function abgegebeneNachweise(q: Db | Tx): Promise<Map<string, Zeilenbetraege>> {
  const f = schema.svPortalFilings;
  const zeilen = await q
    .select({ id: f.id, gegenstand: f.gegenstand, werte: f.werte, revokesId: f.revokesId })
    .from(f)
    .where(eq(f.art, "beitragsnachweis"))
    .orderBy(asc(f.createdAt), asc(f.id));
  const zurueckgenommen = new Set(zeilen.map((z) => z.revokesId));
  return new Map(zeilen.filter((z) => !z.revokesId && !zurueckgenommen.has(z.id)).map((z) => [z.gegenstand, zeilenbetraege(z.werte)]));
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

/** Abgegebene Monate einer Einzugsstelle vor dem Monat, soweit sie ganz abgerechnet sind; für die übrigen steht der Unterschied noch nicht fest */
function abgegebeneMonate(d: ListenDaten, stelle: Einzugsstelle, jahr: number, monat: number): AbgegebenerMonat[] {
  return [...d.abgegeben].flatMap(([gegenstand, abgegeben]) => {
    const m = /^beitragsnachweis:(\d{4})-(\d{2}):(.*)$/.exec(gegenstand);
    if (!m || m[3] !== stelle.betriebsnummer) return [];
    const [j, mo] = [Number(m[1]), Number(m[2])];
    if (nummer(j, mo) >= nummer(jahr, monat) || nochOffen(d, j, mo).some((x) => bei(stelle)(x.person))) return [];
    const abrechnungen = d.abrechnungen.filter((a) => a.jahr === j && a.monat === mo && bei(stelle)(a.person));
    return [{ jahr: j, monat: mo, abgegeben, abrechnungen }];
  });
}

/** Kasse, bei der im Vormonat zuletzt jemand versichert war: Ein Unterschied aus dieser Zeit braucht noch einen Nachweis */
function mitRest(d: ListenDaten, jahr: number, monat: number): Einzugsstelle[] {
  const vor = nummer(jahr, monat) - 1;
  return d.abrechnungen
    .filter((a) => nummer(a.jahr, a.monat) === vor)
    .flatMap((a) => {
      const stelle = einzugsstelle(a.person);
      return stelle && Object.keys(unterschiedVormonate(stelle, abgegebeneMonate(d, stelle, jahr, monat))).length > 0 ? [stelle] : [];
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
  const abrechnungen = d.abrechnungen.filter((a) => a.jahr === jahr && a.monat === monat);
  const beschaeftigt = nochOffen(d, jahr, monat);
  const stellen = new Map<string, Einzugsstelle>();
  for (const stelle of [...[...abrechnungen, ...beschaeftigt].map((a) => einzugsstelle(a.person)), ...mitRest(d, jahr, monat)]) {
    if (stelle && !stellen.has(stelle.betriebsnummer)) stellen.set(stelle.betriebsnummer, stelle);
  }
  return [...stellen.values()].map((stelle) => {
    const offen = beschaeftigt.filter((m) => bei(stelle)(m.person));
    const geschaetzt = offen.flatMap((m) => schaetzung.find((s) => s.employeeId === m.id)?.abrechnung ?? []).filter((a) => bei(stelle)(a.person));
    const nummern = new Set(geschaetzt.map((a) => a.person.personalnummer));
    return beitragsnachweis({
      jahr,
      monat,
      einzugsstelle: stelle,
      abrechnungen: abrechnungen.filter((a) => bei(stelle)(a.person)),
      geschaetzt,
      ohneAbrechnung: offen.filter((m) => !nummern.has(m.person.personalnummer)).map((m) => nameVon(m.person)),
      vormonate: unterschiedVormonate(stelle, abgegebeneMonate(d, stelle, jahr, monat)),
      steuernummer: d.steuernummer,
    });
  });
}

/** Beitragsnachweise mit den voraussichtlichen Beiträgen, wie die Seite sie zeigt und ein Vermerk sie festhält */
export const nachweiseMitSchaetzung = async (d: ListenDaten, jahr: number, monat: number, q: Db | Tx = db): Promise<Beitragsnachweis[]> =>
  beitragsnachweiseImMonat(d, jahr, monat, nochOffen(d, jahr, monat).length > 0 ? await beitragsschaetzung(jahr, monat, q) : []);

export const beitragsnachweisTitel = (b: Beitragsnachweis): string =>
  `Beitragsnachweis ${monatsname(b.jahr, b.monat)} · ${b.einzugsstelle.name || b.einzugsstelle.betriebsnummer || "Krankenkasse fehlt"}`;

/**
 * Alle DEÜV-Meldungen bis zum Jahr, je Mitarbeiter mit Sozialversicherung. Fällt der Anlass in einen Monat, den jemand
 * anderes abrechnet, meldet der auch; ein Jahr, das ganz ruht, hat kein Entgelt zu melden.
 */
export function alleMeldungen(d: ListenDaten, bisJahr: number): (DeuevMeldung & { employeeId: string })[] {
  return d.mitarbeiter.flatMap((m) => {
    const ruht = (jahr: number, monat: number) => m.ohneLohn(jahr, monat) === "ruhend";
    const ruhtDasJahr = (jahr: number) => Array.from({ length: 12 }, (_, i) => i + 1).every((monat) => !imMonat(m.person, jahr, monat) || ruht(jahr, monat));
    return meldungen(
      {
        employeeId: m.id,
        person: m.person,
        personImMonat: m.imMonat,
        abrechnungen: d.abrechnungen.filter((a) => a.employeeId === m.id),
        zahltage: d.zahltage,
        steuernummer: d.steuernummer,
        sofortmeldung: d.sofortmeldung,
        ruht,
      },
      bisJahr,
    )
      .filter((x) => m.ohneLohn(kalenderjahr(x.anlass), Number(x.anlass.slice(5, 7))) !== "extern")
      .filter((x) => x.art !== "jahresmeldung" || !ruhtDasJahr(kalenderjahr(x.anlass)))
      .map((meldung) => ({ ...meldung, employeeId: m.id }));
  });
}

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
