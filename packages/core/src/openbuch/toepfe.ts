import { type Cents, roundHalfAwayFromZero, type BasisPoints } from "../money.ts";

/*
 * Töpfe: Geld auf dem Geschäftskonto für einen Zweck beiseitelegen, ohne es zu bewegen. Jeder Zahlungseingang füllt sie nach
 * ihren Regeln. Der Stand wird jedes Mal aus den Umsätzen gerechnet: Ordnest du eine Zahlung später einer Rechnung zu oder
 * erkennst sie als Steuererstattung, stimmen die Töpfe ohne Nacharbeit.
 */

export const TOPF_ARTEN = ["prozent", "netto", "umsatzsteuer", "betrag"] as const;
/** `prozent` vom ganzen Eingang, `netto` vom Eingang ohne Umsatzsteuer, `umsatzsteuer` genau die aus der Rechnung, `betrag` fest je Eingang */
export type TopfArt = (typeof TOPF_ARTEN)[number];

export const MAX_TOEPFE = 20;

export interface TopfRegel {
  /** Gilt für Eingänge ab diesem Tag bis zur nächsten Fassung; eine geänderte Regel verteilt Vergangenes nicht neu */
  ab: string;
  art: TopfArt;
  satz: BasisPoints | null;
  betrag: Cents | null;
  /** Obergrenze; darüber füllt sich der Topf nicht. null = keine */
  ziel: Cents | null;
  /** Leer = alle */
  konten: readonly string[];
  kontakte: readonly string[];
  arten: readonly string[];
  /** Angehalten: füllt sich nicht mehr, behält aber seinen Stand */
  aktiv: boolean;
}

export interface Topf {
  id: string;
  /** Älteste zuerst, je Tag die zuletzt gespeicherte hinten */
  regeln: readonly TopfRegel[];
  /** Von Hand hinein (+) oder heraus (−), auch eine Überweisung aufs Rücklagekonto */
  bewegungen: readonly { datum: string; betrag: Cents }[];
}

/** Ein Teil eines Bankumsatzes, der Einnahme ist, etwa eine von zwei damit bezahlten Rechnungen; negativ bei Rücklastschrift und Erstattung an den Kunden */
export interface TopfEingang {
  umsatzId: string;
  datum: string;
  betrag: Cents;
  /** Darin enthaltene Umsatzsteuer; 0, solange keine Rechnung oder Kategorie sie nennt */
  steuer: Cents;
  konto: string;
  kontakt: string | null;
  /** „rechnung“, „offen“ oder die Einnahmekategorie */
  art: string;
}

export interface TopfAnteil {
  topfId: string;
  umsatzId: string;
  datum: string;
  betrag: Cents;
}

const passt = (liste: readonly string[], wert: string | null) => liste.length === 0 || (wert !== null && liste.includes(wert));

const regelAm = (topf: Topf, tag: string) => topf.regeln.findLast((r) => r.ab <= tag) ?? null;

const summe = (teile: readonly TopfEingang[]): Cents => teile.reduce((s, t) => s + t.betrag, 0);

/** Was die Regel aus den passenden Teilen eines Umsatzes nimmt; der feste Betrag gilt einmal je Umsatz, nicht je Rechnung darin */
function anteil(regel: TopfRegel, teile: readonly TopfEingang[]): Cents {
  if (regel.art === "betrag") return Math.sign(summe(teile)) * Math.min(regel.betrag ?? 0, Math.abs(summe(teile)));
  if (regel.art === "umsatzsteuer") return teile.reduce((s, t) => s + t.steuer, 0);
  return teile.reduce((s, t) => s + roundHalfAwayFromZero(((regel.art === "netto" ? t.betrag - t.steuer : t.betrag) * (regel.satz ?? 0)) / 10_000), 0);
}

/**
 * Stand jedes Topfes und was jeder Eingang gebracht hat. Töpfe füllen sich in ihrer Reihenfolge und zusammen nie mit mehr,
 * als eingegangen ist; keiner steht über seinem Ziel oder unter null.
 */
export function fuelleToepfe(toepfe: readonly Topf[], eingaenge: readonly TopfEingang[]): { stand: Map<string, Cents>; anteile: TopfAnteil[] } {
  const stand = new Map(toepfe.map((t) => [t.id, 0]));
  const anteile: TopfAnteil[] = [];
  const umsaetze = new Map<string, TopfEingang[]>();
  for (const e of eingaenge) umsaetze.set(e.umsatzId, [...(umsaetze.get(e.umsatzId) ?? []), e]);
  const ereignisse = [
    ...[...umsaetze.values()].map((teile) => ({ datum: teile[0]!.datum, teile })),
    ...toepfe.flatMap((topf) => topf.bewegungen.map(({ datum, betrag }) => ({ datum, topf, betrag }))),
    // Am selben Tag erst die Eingänge: Was heute hereinkam, lässt sich heute schon entnehmen
  ].sort((a, b) => a.datum.localeCompare(b.datum) || Number("topf" in a) - Number("topf" in b));
  for (const e of ereignisse) {
    if ("topf" in e) {
      stand.set(e.topf.id, Math.max(0, stand.get(e.topf.id)! + e.betrag));
      continue;
    }
    const uebrig = { betrag: Math.abs(summe(e.teile)) };
    for (const topf of toepfe) {
      const regel = regelAm(topf, e.datum);
      if (!regel?.aktiv) continue;
      const passende = e.teile.filter((t) => passt(regel.konten, t.konto) && passt(regel.kontakte, t.kontakt) && passt(regel.arten, t.art));
      const bisher = stand.get(topf.id)!;
      const roh = anteil(regel, passende);
      const hoehe = Math.min(Math.abs(roh), uebrig.betrag);
      const betrag = roh >= 0 ? Math.min(hoehe, regel.ziel === null ? hoehe : Math.max(0, regel.ziel - bisher)) : -Math.min(hoehe, bisher);
      if (betrag === 0) continue;
      uebrig.betrag -= Math.abs(betrag);
      stand.set(topf.id, bisher + betrag);
      anteile.push({ topfId: topf.id, umsatzId: e.teile[0]!.umsatzId, datum: e.datum, betrag });
    }
  }
  return { stand, anteile };
}
