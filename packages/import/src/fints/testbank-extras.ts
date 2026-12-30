import { kalenderjahr } from "@haben/core";
import type { FintsTestbankKonto, FintsTestbankUmsatz } from "./testbank-typen.ts";

/*
 * Aufträge der nachgebauten Bank neben dem Umsatzabruf (testbank.ts): Saldenabfrage (HKSAL, Antwort HISAL Version 7),
 * Kreditkartenumsätze (HKKKU, HIKKU Version 1) und elektronische Kontoauszüge (HKEKA, HIEKA Version 5). Die Bank bietet einen
 * Auftrag nur an, wenn die Optionen dazu etwas nennen; Tests ohne sie sehen dieselben Bankdaten wie bisher.
 */

export interface FintsTestbankSaldo {
  /** Beträge mit Komma, negativ für Soll */
  gebucht: string;
  vorgemerkt?: string;
  kreditlinie?: string;
  verfuegbar?: string;
}

export interface FintsTestbankKarte {
  /** Kartennummer, wie die Bank sie im UPD nennt */
  nummer: string;
  name: string;
  saldo?: string;
  umsaetze: (Pick<FintsTestbankUmsatz, "betrag" | "name" | "zweck" | "ref"> & {
    /** Tag des Kaufs und der Buchung, YYYY-MM-DD */
    kauf: string;
    gebucht: string;
    fremd?: { betrag: string; waehrung: string; kurs: string };
  })[];
}

export interface FintsTestbankAuszug {
  von: string;
  bis: string;
  nummer: number;
  pdf: string;
}

export interface FintsTestbankExtras {
  /** Weitere Anmeldenamen mit derselben PIN und denselben Konten */
  weitereBenutzer?: string[];
  salden?: Record<string, FintsTestbankSaldo>;
  karten?: FintsTestbankKarte[];
  /** Elektronische Kontoauszüge je IBAN */
  auszuege?: Record<string, FintsTestbankAuszug[]>;
}

const tag = (iso: string) => iso.replaceAll("-", "");
const esc = (text: string) => text.replace(/[?+:'@]/g, (c) => `?${c}`);
const betrag = (text: string) => text.replace("-", "");
const seite = (text: string) => (text.startsWith("-") ? "D" : "C");
const binaer = (daten: string) => `@${Buffer.byteLength(daten, "latin1")}@${daten}`;

/** Parameter der Aufträge für die BPD */
export const extrasBpd = (e: FintsTestbankExtras, r: number): string[] => [
  ...(e.salden ? [`HISALS:{n}:7:${r}+1+1+0`] : []),
  ...(e.karten ? [`HIKKUS:{n}:1:${r}+1+1+0+90:N:J:N`] : []),
  ...(e.auszuege ? [`HIEKAS:{n}:5:${r}+1+1+0+J:N:N:3`] : []),
];

/** Zusätze zu HIPINS: keiner der Aufträge verlangt eine TAN */
export const extrasVorfaelle = (e: FintsTestbankExtras): string => `${e.karten ? ":HKKKU:N" : ""}${e.auszuege ? ":HKEKA:N" : ""}`;

export const extrasErlaubt = (e: FintsTestbankExtras, iban: string): string => (e.auszuege?.[iban] ? "+HKEKA:1" : "");

/** Kreditkarten im UPD: Kontoart 50 bis 59, ohne IBAN */
export const kartenUpd = (e: FintsTestbankExtras, r: number, blz: string, benutzer: string): string[] =>
  (e.karten ?? []).map((k) => `HIUPD:{n}:6:${r}+${k.nummer}::280:${blz}++${esc(benutzer)}+50+EUR+Max Mustermann++${esc(k.name)}++HKKKU:1`);

const AUSGEFUEHRT = (r: number) => `HIRMS:{n}:2:${r}+0020::Der Auftrag wurde ausgeführt.`;

export function saldoAntwort(
  e: FintsTestbankExtras,
  r: number,
  konto: FintsTestbankKonto | undefined,
  heute = new Date().toISOString().slice(0, 10),
): string[] {
  const s = konto && e.salden?.[konto.iban];
  if (!s) return [`HIRMS:{n}:2:${r}+9010::Kein Saldo.`];
  const saldo = (wert: string) => `${seite(wert)}:${betrag(wert)}:EUR:${tag(heute)}`;
  const geld = (wert: string | undefined) => (wert ? `${betrag(wert)}:EUR` : "");
  return [
    AUSGEFUEHRT(r),
    `HISAL:{n}:7:${r}+${konto.iban}+${esc(konto.name)}+EUR+${saldo(s.gebucht)}+${s.vorgemerkt ? saldo(s.vorgemerkt) : ""}+${geld(s.kreditlinie)}+${geld(s.verfuegbar)}`,
  ];
}

export function kartenAntwort(e: FintsTestbankExtras, r: number, nummer: string | undefined, von = "2000-01-01", bis = "2099-12-31"): string[] {
  const karte = e.karten?.find((k) => k.nummer === nummer);
  if (!karte) return [`HIRMS:{n}:2:${r}+9210::Karte unbekannt.`];
  const zeilen = karte.umsaetze
    .filter((u) => u.gebucht >= von && u.gebucht <= bis)
    .map((u) => {
      const f = u.fremd ?? { betrag: u.betrag, waehrung: "EUR", kurs: "" };
      const felder = [
        nummer,
        tag(u.kauf),
        tag(u.gebucht),
        "",
        tag(u.gebucht),
        betrag(f.betrag),
        f.waehrung,
        seite(u.betrag),
        f.kurs,
        betrag(u.betrag),
        "EUR",
        seite(u.betrag),
      ];
      return [...felder, esc(u.zweck), "", "", "", "", "", "", "", "DE", esc(u.name), "", "N", esc(u.ref)].join(":");
    });
  const saldo = karte.saldo ? `${seite(karte.saldo)}:${betrag(karte.saldo)}:EUR:${tag(bis)}` : "";
  return [AUSGEFUEHRT(r), `HIKKU:{n}:1:${r}+${nummer}++${saldo}+++${zeilen.join("+")}`];
}

export function auszugAntwort(e: FintsTestbankExtras, r: number, iban = ""): string[] {
  const auszuege = e.auszuege?.[iban] ?? [];
  if (auszuege.length === 0) return [`HIRMS:{n}:2:${r}+3010::Es liegen keine Kontoauszüge vor.`];
  return [
    AUSGEFUEHRT(r),
    ...auszuege.map((a) => `HIEKA:{n}:5:${r}+3+${tag(a.von)}:${tag(a.bis)}+${tag(a.bis)}+${kalenderjahr(a.bis)}+${a.nummer}+${binaer(a.pdf)}`),
  ];
}
