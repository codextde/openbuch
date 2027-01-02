import { type Cents, formatEuro } from "@haben/core";
import { type CamtSaldo, type CamtTeil, parseCamt053, text } from "../camt.ts";
import type { Tx } from "../common.ts";
import { kurz } from "../hinweise.ts";
import type { ParsedStatement } from "../types.ts";

/*
 * CAMT.052, der Bericht über den laufenden Tag, als Datei (etwa aus Holvi). Umsätze liest derselbe Leser wie in CAMT.053: Nennt der
 * Auszug vom Abend denselben Umsatz, erkennt ihn die Dublettenprüfung. Anders sind die Salden und dass eine Datei mehrere Stände
 * desselben Tages enthalten kann. Quelle: DFÜ-Abkommen der DK, Anlage 3 V26.11, Kap. 7.
 */

export const isCamt052 = (xml: string): boolean => /<(\w+:)?BkToCstmrAcctRpt[\s>/]/.test(xml);

/** CLAV, ITAV und FWAV nennen den verfügbaren Betrag, je nach Bank mit Kreditlinie, und sind kein Kontostand */
const SCHLUSSSALDO = "CLBD";
const ZWISCHENSTAND = "ITBD";
const ANFANGSSALDEN = ["OPBD", "PRCD"];

/** Derselbe Code kann zweimal kommen, als Stand vor und nach den Umsätzen */
const betraege = (salden: readonly CamtSaldo[], code: string): Cents[] => salden.filter((s) => s.code === code).map((s) => s.betrag);

const anfangssaldo = (salden: readonly CamtSaldo[]) => ANFANGSSALDEN.flatMap((code) => betraege(salden, code).slice(0, 1))[0];
const gebuchterSaldo = (salden: readonly CamtSaldo[]) => betraege(salden, SCHLUSSSALDO).at(-1) ?? betraege(salden, ZWISCHENSTAND).at(-1);

type Zahl = Map<string, number>;
const kennung = (t: Tx) => [t.bookingDate, t.amount, t.bankReference, t.endToEndId, t.counterpartyIban, t.purpose].join("|");

function gezaehlt(txs: readonly Tx[]): Zahl {
  const zahl: Zahl = new Map();
  for (const t of txs) zahl.set(kennung(t), (zahl.get(kennung(t)) ?? 0) + 1);
  return zahl;
}
const enthaelt = (viele: Zahl, wenige: Zahl) => [...wenige].every(([k, anzahl]) => (viele.get(k) ?? 0) >= anzahl);

/** Stand, den ein Bericht nennt: Tag, dann Zeitpunkt der Erstellung, Ende des Zeitraums und laufende Nummer */
const STAENDE: ((knoten: unknown) => number)[] = [
  (b) => Date.parse((text(b, "FrToDt", "ToDtTm") ?? "").slice(0, 10)),
  (b) => Date.parse(text(b, "CreDtTm") ?? ""),
  (b) => Date.parse(text(b, "FrToDt", "ToDtTm") ?? ""),
  (b) => Number(text(b, "ElctrncSeqNb") ?? Number.NaN),
];

/** Die Berichte nach den Ständen, die alle nennen; null, wenn sich daran keiner vom anderen unterscheidet */
function nachZeit(teile: CamtTeil[]): CamtTeil[] | null {
  const werte = new Map(teile.map((t) => [t, STAENDE.map((stand) => stand(t.knoten))]));
  const nennenAlle = STAENDE.flatMap((_, i) => (teile.every((t) => Number.isFinite(werte.get(t)![i])) ? [i] : []));
  const vergleich = (a: CamtTeil, b: CamtTeil) => nennenAlle.map((i) => werte.get(a)![i]! - werte.get(b)![i]!).find((d) => d !== 0) ?? 0;
  return teile.some((t) => vergleich(teile[0]!, t) !== 0) ? teile.toSorted(vergleich) : null;
}

/** Der jüngste Bericht zuletzt, gleich in welcher Reihenfolge die Bank sie in die Datei schreibt */
function nachStand(teile: CamtTeil[]): CamtTeil[] {
  const geordnet = nachZeit(teile);
  if (geordnet) return geordnet;
  // Ohne Zeitangabe ist der vollere Bericht der jüngere
  const zahlen = teile.map((t) => gezaehlt(t.umsaetze));
  const jeder = (passt: (vorher: Zahl, hier: Zahl) => boolean) => zahlen.every((z, i) => i === 0 || passt(zahlen[i - 1]!, z));
  return jeder((vorher, hier) => enthaelt(vorher, hier)) && !jeder((vorher, hier) => enthaelt(hier, vorher)) ? teile.toReversed() : teile;
}

/**
 * Umsätze aller Berichte. Ein Bericht wiederholt den früheren, wenn er alles nennt, was darin stand; sonst nennt er nur das Neue. Eine
 * Referenz der Bank gibt es nur einmal. `wiederholt` zählt `alles` als neu, wenn es falsch ist: die andere Lesart derselben Datei.
 */
function umsaetzeAller(teile: readonly CamtTeil[], wiederholt: boolean): { txs: Tx[]; unsicher: Tx[] } {
  const txs: Tx[] = [];
  const unsicher: Tx[] = [];
  const datei: Zahl = new Map();
  // let: die Umsätze des vorigen Berichts
  let voriger: Zahl = new Map();
  for (const { umsaetze } of teile) {
    const hier = gezaehlt(umsaetze);
    const bekannt: Zahl = !wiederholt ? new Map() : enthaelt(hier, datei) ? new Map(datei) : enthaelt(hier, voriger) ? voriger : new Map();
    const gesehen: Zahl = new Map();
    for (const t of umsaetze) {
      const k = kennung(t);
      const nummer = (gesehen.get(k) ?? 0) + 1;
      gesehen.set(k, nummer);
      if (nummer > ((t.bankReference ? datei : bekannt).get(k) ?? 0)) txs.push(t);
      else if (!t.bankReference) unsicher.push(t);
    }
    for (const [k, anzahl] of hier) datei.set(k, Math.max(anzahl, datei.get(k) ?? 0));
    voriger = hier;
  }
  return { txs, unsicher };
}

const summe = (txs: readonly Tx[]) => txs.reduce((s, t) => s + t.amount, 0);

function berichte(inDatei: CamtTeil[], result: ParsedStatement): Tx[] {
  const teile = nachStand(inDatei);
  const juengster = teile.at(-1)!.salden;
  const schluss = betraege(juengster, SCHLUSSSALDO).at(-1);
  const zwischenstand = betraege(juengster, ZWISCHENSTAND).at(-1);
  const gebucht = gebuchterSaldo(juengster);
  const anfang = anfangssaldo(teile[0]!.salden);
  const gehtAuf = (txs: readonly Tx[]) => anfang !== undefined && gebucht !== undefined && anfang + summe(txs) === gebucht;

  // Ob ein Bericht wiederholt oder nur das Neue nennt, belegen die Salden
  const mitWiederholung = umsaetzeAller(teile, true);
  const jeder = umsaetzeAller(teile, false).txs;
  const nurNeues = !gehtAuf(mitWiederholung.txs) && gehtAuf(jeder);
  const txs = nurNeues ? jeder : mitWiederholung.txs;
  // Ohne Zeitangabe ist offen, welcher Bericht der jüngste ist: Dann muss jeder für sich vom selben Anfang auf seinen Stand führen
  const jederGanz = teile.every(({ salden, umsaetze }) => anfangssaldo(salden) === anfang && anfang! + summe(umsaetze) === gebuchterSaldo(salden));
  const unsicher = nurNeues || (gehtAuf(txs) && (nachZeit(teile) || jederGanz)) ? undefined : mitWiederholung.unsicher[0];

  // Kontostand ist nur der Schlusssaldo des jüngsten Berichts. Ein Zwischenstand vom Mittag stünde sonst über dem Auszug vom Abend
  delete result.openingBalance;
  delete result.closingBalance;
  if (schluss !== undefined) result.closingBalance = schluss;
  // Nennt der Bericht nur die Umsätze seit dem vorigen, gehört sein Anfangssaldo zu Umsätzen, die hier fehlen
  const passt = gebucht === undefined || anfang === undefined || gehtAuf(txs);
  if (anfang !== undefined && passt) result.openingBalance = anfang;

  if (!passt)
    result.warnings.push(
      `Anfangssaldo und Umsätze ergeben nicht den gebuchten Saldo von ${formatEuro(gebucht!)}. Vermutlich enthält der Bericht nicht alle Umsätze des Tages; der Auszug CAMT.053 ergänzt sie.`,
    );
  if (gebucht === undefined)
    result.warnings.push("Der Bericht nennt keinen gebuchten Saldo. OpenBuch übernimmt die Umsätze, der Kontostand bleibt der bisherige.");
  else if (schluss === undefined)
    result.warnings.push(
      `Die Bank nennt ${formatEuro(zwischenstand!)} als Zwischenstand. Ein Kontostand ist das noch nicht: Was sie am selben Tag später bucht, steht erst in der nächsten Datei.`,
    );
  if (unsicher)
    result.warnings.push(
      `Mehrere Berichte der Datei nennen denselben Umsatz ohne Referenz (${formatEuro(unsicher.amount)}, ${kurz(unsicher.purpose || unsicher.counterpartyName)}). OpenBuch zählt ihn einmal. Waren es mehrere, ergänzt sie der Auszug CAMT.053.`,
    );
  return txs;
}

/** ISO 20022 camt.052 (Versionen .001.02 bis .001.08). Nur ein Konto pro Datei. */
export const parseCamt052 = (xml: string): ParsedStatement => parseCamt053(xml, berichte);
