import { addDays } from "../holidays.ts";
import type { Cents } from "../money.ts";

/*
 * Was von den Löhnen einer Person noch zu zahlen ist, je Monat und nicht je Abrechnung: Nach einer Korrektur oder einem Storno
 * gilt die neue Abrechnung, gezahlt ist aber, was zu irgendeiner Abrechnung des Monats geflossen ist. Ein Umsatz im Bankabgleich
 * nennt weder Monat noch Abrechnung und findet sie über Betrag und Tag.
 */

/** abschlag: vorab gezahlt und in der Abrechnung schon abgezogen; umsatz: im Bankabgleich dem Lohn zugeordnet */
export type LohnzahlungArt = "datei" | "auftrag" | "bar" | "vermerk" | "abschlag" | "umsatz";

export interface Lohnzahlung {
  art: LohnzahlungArt;
  betrag: Cents;
  /** Frühester Tag, an dem die Bank sie buchen konnte; null, wenn der Tag nichts sagt */
  seit: string | null;
  /** Die Buchhaltung kennt sie: aus der Kasse oder im Bankabgleich zugeordnet */
  verbucht: boolean;
}

export interface Lohnmonat {
  /** Schlüssel der gültigen Abrechnung */
  id: string;
  person: string;
  zahltag: string;
  /** Auszahlung der gültigen Abrechnung und Abschlag, ohne was ein anderer Monat verrechnet */
  soll: Cents;
  /** Zahlungen zu allen Abrechnungen des Monats, auch den stornierten */
  zahlungen: readonly Lohnzahlung[];
}

/** Dem Lohn zugeordneter Umsatz, der keine Überweisung aus OpenBuch nennt; negativ, wenn das Geld zurückkam */
export interface Lohnumsatz {
  /** Wem das Konto gehört; mehrere bei gemeinsamem Konto oder nach einer Wiedereinstellung */
  personen: readonly string[];
  betrag: Cents;
  tag: string;
}

export interface LohnZahlstand {
  /** Zu zahlen, mit Abschlag */
  soll: Cents;
  /** Jetzt zu zahlen */
  offen: Cents;
  /** Über das hinaus gezahlt, was zu zahlen war */
  ueberzahlt: Cents;
  /** Was zu zahlen wäre, wenn keine Datei hochgeladen ist; das weiß nur die Person */
  ohneDateien: Cents;
  gezahlt: Record<LohnzahlungArt, Cents>;
  /** Davon kennt die Buchhaltung */
  verbucht: Cents;
}

/** So lange vor dem Zahltag kann ein Umsatz schon der Lohn dieses Monats sein */
const VOR_DEM_ZAHLTAG = 15;
const ARTEN: readonly LohnzahlungArt[] = ["datei", "auftrag", "bar", "vermerk", "abschlag", "umsatz"];

const abstand = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b));
const summe = (zahlungen: readonly Lohnzahlung[]): Cents => zahlungen.reduce((s, z) => s + z.betrag, 0);

interface Stand extends Lohnmonat {
  zahlungen: Lohnzahlung[];
}
const rest = (m: Stand): Cents => m.soll - summe(m.zahlungen);

/** Der Umsatz zeigt eine Zahlung, die OpenBuch schon kennt */
function bestaetigt(monate: readonly Stand[], u: Lohnumsatz): boolean {
  for (const m of monate) {
    const stelle = m.zahlungen.findIndex((z) => !z.verbucht && z.betrag === u.betrag && (z.seit === null || z.seit <= u.tag));
    if (stelle < 0) continue;
    m.zahlungen[stelle] = { ...m.zahlungen[stelle]!, verbucht: true };
    return true;
  }
  return false;
}

const eintragen = (m: Stand, betrag: Cents) => m.zahlungen.push({ art: "umsatz", betrag, seit: null, verbucht: true });

function zahlungEintragen(monate: readonly Stand[], u: Lohnumsatz): void {
  if (bestaetigt(monate, u)) return;
  const genau = monate.find((m) => rest(m) === u.betrag);
  if (genau) return void eintragen(genau, u.betrag);
  const offene = monate.filter((m) => rest(m) > 0);
  const ziele = offene.length > 0 ? offene : monate;
  // Wem ein Teilbetrag auf einem gemeinsamen Konto gilt, ist nicht zu sagen; dann warnt der Saldo der Lohnverbindlichkeiten
  if (new Set(ziele.map((m) => m.person)).size !== 1) return;
  const zuViel = offene.reduce((uebrig, m) => {
    const teil = Math.min(rest(m), uebrig);
    if (teil > 0) eintragen(m, teil);
    return uebrig - teil;
  }, u.betrag);
  if (zuViel > 0) eintragen(ziele[0]!, zuViel);
}

/** Zurück kommt eine Überzahlung oder eine Überweisung, die nicht ankam */
function rueckzahlungEintragen(monate: readonly Stand[], u: Lohnumsatz): void {
  const ziel =
    monate.find((m) => rest(m) === u.betrag) ??
    monate.find((m) => m.zahlungen.some((z) => z.betrag === -u.betrag)) ??
    monate.find((m) => summe(m.zahlungen) >= -u.betrag);
  if (ziel) eintragen(ziel, u.betrag);
}

function auswerten({ soll, zahlungen }: Stand): LohnZahlstand {
  const stand = soll - summe(zahlungen);
  return {
    soll,
    offen: Math.max(stand, 0),
    ueberzahlt: Math.max(-stand, 0),
    ohneDateien: Math.max(soll - summe(zahlungen.filter((z) => z.art !== "datei" || z.verbucht)), 0),
    gezahlt: Object.fromEntries(ARTEN.map((art) => [art, summe(zahlungen.filter((z) => z.art === art))])) as Record<LohnzahlungArt, Cents>,
    verbucht: summe(zahlungen.filter((z) => z.verbucht)),
  };
}

/** Je Monat, was zu zahlen und was gezahlt ist; Umsätze zählen zum Monat mit dem nächsten Zahltag, zuerst wo der Betrag genau passt */
export function lohnZahlstaende(monate: readonly Lohnmonat[], umsaetze: readonly Lohnumsatz[]): Map<string, LohnZahlstand> {
  const staende = monate.map((m): Stand => ({ ...m, zahlungen: [...m.zahlungen] }));
  for (const u of umsaetze.toSorted((a, b) => a.tag.localeCompare(b.tag))) {
    const passende = staende
      .filter((m) => u.personen.includes(m.person) && addDays(m.zahltag, -VOR_DEM_ZAHLTAG) <= u.tag)
      .toSorted((a, b) => abstand(a.zahltag, u.tag) - abstand(b.zahltag, u.tag));
    if (u.betrag > 0) zahlungEintragen(passende, u);
    else rueckzahlungEintragen(passende, u);
  }
  return new Map(staende.map((m) => [m.id, auswerten(m)]));
}
