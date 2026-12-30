import {
  addDays,
  offeneVorauszahlungstermine,
  periodLabel,
  sondervorauszahlungTermin,
  STEUERARTEN,
  steuerAusfuehrung,
  zweckSondervorauszahlung,
  zweckUmsatzsteuer,
  zahlungenUmhaengen,
  zweckVorauszahlung,
  type Cents,
} from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { db, type Db, type Tx } from "../../db/index.ts";
import { letzteVorauszahlungen } from "../bank/index.ts";
import { angemeldeteSondervorauszahlungen } from "../liquiditaet/index.ts";
import { type Company, loadCompany, loadFrequencies } from "../stammdaten/index.ts";
import { ersetzteZeitraeume, ustvaPosten } from "../umsatzsteuer/index.ts";
import { erledigteSchluessel } from "./erledigt.ts";
import { nichtAus, ueberweisungPosten, unterwegs } from "./posten.ts";
import { type Steuerweg, ueberwieseneSteuern } from "./steuerwege.ts";
import type { Auftragsinhalt, Zahlungszeile } from "./zeile.ts";

/*
 * Steuern, die per Überweisung gezahlt werden: jede gesendete Voranmeldung mit offener Zahllast, die angemeldete
 * Sondervorauszahlung und die Vorauszahlungen laut Bescheid (§ 37 EStG, § 31 KStG, § 19 GewStG).
 */

/** So früh steht ein Vorauszahlungstermin in der Liste, so lange nach dem Termin fehlt noch eine Zahlung */
const VORLAUF_TAGE = 45;
/** So früh vor dem Termin gehört eine Abbuchung noch zu ihm und nicht zum vorigen */
const ZAHLBAR_AB_TAGE = 25;
/** Eine zugeordnete Zahlung deckt Termine bis 30 Tage danach ab (wie die Liquiditätsvorschau) */
const DECKT_TAGE = 30;

interface Steuerposten {
  /** Steht als `steuer` an der erzeugten Überweisung */
  schluessel: string;
  titel: string;
  faellig: string;
  betrag: Cents;
  zweck: string;
  weg: Steuerweg;
}

async function umsatzsteuer(weg: Steuerweg): Promise<Steuerposten[]> {
  const { posten } = await ustvaPosten();
  return posten
    .filter((p) => p.offen > 0 && p.faellig >= weg.ab)
    .map((p) => ({
      schluessel: `ust:${p.vatReturnId}`,
      titel: `Umsatzsteuer ${periodLabel(p)}${p.berichtigt ? " (Berichtigung)" : ""}`,
      faellig: p.faellig,
      betrag: p.offen,
      zweck: zweckUmsatzsteuer(weg.kennung, p),
      weg,
    }));
}

async function sondervorauszahlungen(weg: Steuerweg, company: Company, heute: string): Promise<Steuerposten[]> {
  const [angemeldet, frequencies] = await Promise.all([angemeldeteSondervorauszahlungen(heute), loadFrequencies()]);
  return angemeldet.flatMap(({ jahr, betrag }) => {
    const faellig = sondervorauszahlungTermin(frequencies, jahr, company.bundesland, company.foundedOn)?.datum;
    if (!faellig || faellig < weg.ab) return [];
    return [
      {
        schluessel: `svz:${jahr}`,
        titel: `Umsatzsteuer-Sondervorauszahlung ${jahr}`,
        faellig,
        betrag,
        zweck: zweckSondervorauszahlung(weg.kennung, jahr),
        weg,
      },
    ];
  });
}

/** `seit`: ab diesem Termin, auch wenn er schon lange vorbei ist */
async function vorauszahlungen(wege: ReadonlyMap<string, Steuerweg>, company: Company, heute: string, seit: string): Promise<Steuerposten[]> {
  const zahlungen = await letzteVorauszahlungen(heute);
  return (["est", "kst", "gewst"] as const).flatMap((art) => {
    const weg = wege.get(art);
    if (!weg) return [];
    const betrag = { steuer: weg.betrag, soli: weg.soli, kist: weg.kist };
    const summe = betrag.steuer + betrag.soli + betrag.kist;
    if (summe === 0) return [];
    const letzte = zahlungen.find((z) => z.art === art)?.datum;
    const von = [weg.ab, seit].sort()[1]!;
    const termine = offeneVorauszahlungstermine({
      art,
      von,
      bis: addDays(heute, VORLAUF_TAGE),
      bundesland: company.bundesland,
      bezahltBis: letzte ? addDays(letzte, DECKT_TAGE) : null,
    });
    return termine.map((faellig) => ({
      schluessel: `${art}:${faellig}`,
      titel: `${STEUERARTEN[art]}-Vorauszahlung`,
      faellig,
      betrag: summe,
      zweck: zweckVorauszahlung(art, weg.kennung, faellig, betrag),
      weg,
    }));
  });
}

const UST = "ust:";

/**
 * Was zu Voranmeldungen schon überwiesen und noch nicht zugeordnet ist. Eine Überweisung zu einer Anmeldung für den falschen
 * Zeitraum gilt wie eine Zahlung für die, die sie ersetzen (zahlungenUmhaengen): Das Finanzamt bucht sie dort.
 */
async function voranmeldungenUnterwegs(q: Db | Tx, ohne: string | undefined): Promise<Map<string, Cents>> {
  const { posten } = await ustvaPosten(q);
  const ersetzt = await ersetzteZeitraeume(q);
  const laufend = await ueberweisungPosten(sql`u.steuer like ${`${UST}%`} and ${nichtAus(ohne)}`, { q });
  const zahlungen = laufend.flatMap((p) => {
    const amount = -unterwegs([p]);
    return amount === 0 ? [] : [{ id: p.endToEndId, vatReturnId: p.steuer!.slice(UST.length), amount, bookingDate: p.ausfuehrung }];
  });
  // „Als überwiesen vermerkt“ gilt auch für die Anmeldungen weiter, die eine vermerkte ersetzen
  const vermerkt = await erledigteSchluessel(
    [...ersetzt.keys()].map((id) => `steuer:${UST}${id}`),
    q,
  );
  for (const [key, betrag] of vermerkt) zahlungen.push({ id: key, vatReturnId: key.slice(`steuer:${UST}`.length), amount: -betrag, bookingDate: "" });
  const offen = posten.map((p) => ({ ...p, betrag: p.offen }));
  const summen = new Map<string, Cents>();
  for (const { vatReturnId, amount } of zahlungenUmhaengen(offen, zahlungen, ersetzt))
    if (vatReturnId) summen.set(`${UST}${vatReturnId}`, (summen.get(`${UST}${vatReturnId}`) ?? 0) - amount);
  return summen;
}

/** Was zu diesen Steuern schon überwiesen und noch nicht zugeordnet ist, je Schlüssel; `ohne` diesen Auftrag (transfer_id) */
export async function steuernUnterwegs(schluessel: readonly string[], q: Db | Tx = db, ohne?: string): Promise<Map<string, Cents>> {
  if (schluessel.length === 0) return new Map();
  const andere = schluessel.filter((s) => !s.startsWith(UST));
  const ust = andere.length < schluessel.length ? await voranmeldungenUnterwegs(q, ohne) : new Map<string, Cents>();
  const posten = andere.length > 0 ? await ueberweisungPosten(sql`${inArray(sql`u.steuer`, andere)} and ${nichtAus(ohne)}`, { q }) : [];
  return new Map(schluessel.map((s) => [s, ust.get(s) ?? unterwegs(posten.filter((p) => p.steuer === s))]));
}

/** Termine, zu denen es schon eine Überweisung gibt; ein Termin wird nur einmal gezahlt */
async function erledigteTermine(schluessel: readonly string[], ohne: string | undefined): Promise<Set<string>> {
  if (schluessel.length === 0) return new Set();
  const posten = await ueberweisungPosten(sql`${inArray(sql`u.steuer`, [...schluessel])} and ${nichtAus(ohne)}`);
  return new Set(posten.flatMap((p) => (p.steuer && p.stand !== "nicht_ausgefuehrt" ? [p.steuer] : [])));
}

/** Der früheste Termin im Auftrag („est:2027-03-10“), damit er noch dasteht, wenn jemand erst Wochen später freigibt */
const fruehesterTermin = (auftrag: Auftragsinhalt | undefined): string[] =>
  auftrag?.posten.flatMap(({ steuer }) => steuer?.match(/^(?:est|kst|gewst):(\d{4}-\d{2}-\d{2})$/)?.[1] ?? []) ?? [];

/** Mit `auftrag` so, als gäbe es ihn nicht (liste.ts) */
export async function steuerzeilen(heute: string, auftrag?: Auftragsinhalt): Promise<Zahlungszeile[]> {
  const company = await loadCompany();
  const wege = await ueberwieseneSteuern(company.rechtsform);
  if (wege.size === 0) return [];
  const ust = wege.get("ust");
  const anmeldungen = ust ? await umsatzsteuer(ust) : [];
  const seit = [addDays(heute, -VORLAUF_TAGE), ...fruehesterTermin(auftrag)].sort()[0]!;
  const termine = [...(ust ? await sondervorauszahlungen(ust, company, heute) : []), ...(await vorauszahlungen(wege, company, heute, seit))];
  const aufDemWeg = await steuernUnterwegs(
    anmeldungen.map((p) => p.schluessel),
    db,
    auftrag?.transferId,
  );
  const erledigt = await erledigteTermine(
    termine.map((p) => p.schluessel),
    auftrag?.transferId,
  );
  const offen = [
    ...anmeldungen.map((p) => ({ ...p, unterwegs: Math.min(aufDemWeg.get(p.schluessel) ?? 0, p.betrag) })),
    ...termine.filter((p) => !erledigt.has(p.schluessel)).map((p) => ({ ...p, unterwegs: 0 })),
  ].filter((p) => p.betrag > p.unterwegs);
  return offen.map(({ schluessel, titel, faellig, betrag, zweck, weg, unterwegs: schon }) => ({
    key: `steuer:${schluessel}`,
    art: "steuer",
    id: null,
    titel,
    untertitel: zweck,
    empfaenger: weg.empfaenger,
    iban: weg.iban,
    bic: "",
    zweck,
    notiz: "",
    faellig,
    ausfuehrung: steuerAusfuehrung(faellig, heute),
    betrag: betrag - schon,
    problem: null,
    hinweise: steuerAusfuehrung(faellig, heute) >= faellig ? [{ text: "Kommt erst nach der Fälligkeit an", ernst: true }] : [],
    rueckfragen: [],
    lohn: false,
    seit: addDays(faellig, -ZAHLBAR_AB_TAGE),
    vonKonto: null,
    nachKontoId: null,
    contactId: null,
    beleg: null,
    steuerUnterwegs: schon,
  }));
}
