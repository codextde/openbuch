import {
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
} from "@haben/core";
import { db, type Db, type Tx } from "../../db/index.ts";
import type { SvPortalWert } from "../../db/schema.ts";
import { type Lohnbetrieb, loadLohnbetrieb, sofortmeldungPflicht, type SvLohnDaten, svLohnDaten } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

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
}

export async function listenDaten(q: Db | Tx = db): Promise<ListenDaten> {
  const [lohn, company, betrieb] = await Promise.all([svLohnDaten(q), loadCompany(q), loadLohnbetrieb(q)]);
  return { ...lohn, steuernummer: company.steuernummer, betrieb, sofortmeldung: sofortmeldungPflicht(betrieb) };
}

const imMonat = (p: SvPerson, jahr: number, monat: number) => {
  const { erster, letzter } = monatsgrenzen(jahr, monat);
  return p.lohn.eintritt <= letzter && (p.lohn.austritt === null || p.lohn.austritt >= erster);
};

const nameVon = (p: SvPerson) => `${p.vorname} ${p.nachname}`;

/**
 * Beitragsnachweise eines Monats: je Einzugsstelle, bei der eine festgeschriebene Abrechnung oder ein im Monat
 * Beschäftigter mit Sozialversicherung liegt. Wer noch keine festgeschriebene Abrechnung hat, steht als Hinweis daneben.
 * Wer abgerechnet ist, zählt nur bei der Einzugsstelle seiner Abrechnung: Nach einem Kassenwechsel zeigen die
 * Stammdaten schon die neue Kasse, die Beiträge des Monats gehen aber an die, mit der gerechnet ist. Monate, in denen die
 * Beschäftigung ruht oder jemand anderes abrechnet, haben hier keinen Beitragsnachweis.
 */
export function beitragsnachweiseImMonat(d: ListenDaten, jahr: number, monat: number): Beitragsnachweis[] {
  const abrechnungen = d.abrechnungen.filter((a) => a.jahr === jahr && a.monat === monat);
  const abgerechnet = new Set(abrechnungen.map((a) => a.employeeId));
  const beschaeftigt = d.mitarbeiter
    .filter((m) => !m.ohneLohn(jahr, monat))
    .map((m) => ({ id: m.id, person: m.imMonat(jahr, monat) }))
    .filter((m) => einzugsstelle(m.person) && imMonat(m.person, jahr, monat) && !abgerechnet.has(m.id));
  const stellen = new Map<string, Einzugsstelle>();
  for (const p of [...abrechnungen.map((a) => a.person), ...beschaeftigt.map((m) => m.person)]) {
    const stelle = einzugsstelle(p);
    if (stelle && !stellen.has(stelle.betriebsnummer)) stellen.set(stelle.betriebsnummer, stelle);
  }
  return [...stellen.values()].map((stelle) => {
    const eigene = abrechnungen.filter((a) => einzugsstelle(a.person)?.betriebsnummer === stelle.betriebsnummer);
    const ohneAbrechnung = beschaeftigt.filter((m) => einzugsstelle(m.person)?.betriebsnummer === stelle.betriebsnummer).map((m) => nameVon(m.person));
    return beitragsnachweis({ jahr, monat, einzugsstelle: stelle, abrechnungen: eigene, ohneAbrechnung, steuernummer: d.steuernummer });
  });
}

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
