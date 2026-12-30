import { addDays } from "../holidays.ts";
import type { Cents } from "../money.ts";

/*
 * Was von den Löhnen einer Person noch zu zahlen ist, je Monat und nicht je Abrechnung: Nach einer Korrektur oder einem Storno
 * gilt die neue Abrechnung, gezahlt ist aber, was zu irgendeiner Abrechnung des Monats geflossen ist. Ein Umsatz im Bankabgleich
 * gehört zu der Überweisung, deren Referenz er nennt; ohne Referenz findet er seinen Monat über Person, Betrag und Tag. Was
 * danach zu niemandem oder zu mehreren passt, bleibt unklar: Dann fragt OpenBuch, bevor es noch einmal zahlt.
 */

/** abschlag: vorab gezahlt und in der Abrechnung schon abgezogen; umsatz: im Bankabgleich dem Lohn zugeordnet */
export type LohnzahlungArt = "datei" | "auftrag" | "bar" | "vermerk" | "abschlag" | "umsatz";

export interface Lohnzahlung {
  art: LohnzahlungArt;
  betrag: Cents;
  /** Frühester Tag, an dem die Bank sie buchen konnte; null, wenn der Tag nichts sagt */
  seit: string | null;
  /** Bis dahin müsste die Bank sie gebucht haben */
  bis: string | null;
  /** Die Buchhaltung kennt sie: aus der Kasse oder im Bankabgleich dem Lohn zugeordnet */
  verbucht: boolean;
  /** Ihre Abbuchung steht im Kontoauszug */
  gefunden?: boolean;
  /** Referenz der Überweisung (EndToEndId) und die Datei oder der Auftrag, in dem sie hinausging */
  ref?: string;
  sammler?: string;
}

export interface Lohnmonat {
  /** Schlüssel der gültigen Abrechnung; gilt keine mehr, der letzten */
  id: string;
  person: string;
  zahltag: string;
  /** Auszahlung der gültigen Abrechnung und Abschlag, ohne was ein anderer Monat verrechnet */
  soll: Cents;
  /** Zahlungen zu allen Abrechnungen des Monats, auch den stornierten */
  zahlungen: readonly Lohnzahlung[];
}

/** Im Bankabgleich dem Lohn zugeordneter Umsatz; negativ, wenn das Geld zurückkam */
export interface Lohnumsatz {
  /** Wem das Konto gehört; mehrere bei gemeinsamem Konto oder nach einer Wiedereinstellung, leer, wenn es niemand sagt */
  personen: readonly string[];
  betrag: Cents;
  tag: string;
  /** Überweisungen aus OpenBuch, die er nennt, je mit dem Schlüssel ihres Monats */
  refs?: readonly { ref: string; monat: string }[];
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
  /** Eine zugeordnete Lohnzahlung, die zu niemandem passt und dieser Lohn sein kann */
  unklar: { betrag: Cents; tag: string } | null;
}

export interface LohnZahlstaende {
  /** Je Monat, nach dessen Schlüssel */
  staende: Map<string, LohnZahlstand>;
  /** So viel haben Personen laut Buchhaltung mehr bekommen, als ihnen zusteht, ohne was schon zurück ist */
  ueberzahlt: Cents;
}

/** So lange vor dem Zahltag kann ein Umsatz schon der Lohn dieses Monats sein */
const VOR_DEM_ZAHLTAG = 15;
const ARTEN: readonly LohnzahlungArt[] = ["datei", "auftrag", "bar", "vermerk", "abschlag", "umsatz"];

const summe = (zahlungen: readonly Lohnzahlung[]): Cents => zahlungen.reduce((s, z) => s + z.betrag, 0);

interface Stand extends Lohnmonat {
  zahlungen: Lohnzahlung[];
  /** Ab diesem Tag kann ein Umsatz der Lohn dieses Monats sein */
  ab: string;
}
const rest = (m: Stand): Cents => m.soll - summe(m.zahlungen);
const personenIn = (monate: readonly Stand[]): number => new Set(monate.map((m) => m.person)).size;
const schonFaellig = (m: Pick<Stand, "ab">, u: Lohnumsatz): boolean => m.ab <= u.tag;

const eintragen = (m: Stand, betrag: Cents) => m.zahlungen.push({ art: "umsatz", betrag, seit: null, bis: null, verbucht: true });

const ersetzen = (m: Stand, z: Lohnzahlung, ...neu: Lohnzahlung[]) => m.zahlungen.splice(m.zahlungen.indexOf(z), 1, ...neu);
/** Die Zahlung steht in der Buchhaltung; was der Umsatz davon nicht zeigt, bleibt stehen */
const verbuchen = (m: Stand, z: Lohnzahlung, betrag: Cents = z.betrag) =>
  ersetzen(m, z, { ...z, betrag, verbucht: true }, ...(betrag < z.betrag ? [{ ...z, betrag: z.betrag - betrag }] : []));

const gleichHohe = (m: Stand, u: Lohnumsatz) => m.zahlungen.filter((z) => !z.verbucht && z.betrag === u.betrag);
/** Eine Zahlung, die OpenBuch kennt und die der Umsatz nach Betrag und Tag zeigt */
const erwartete = (m: Stand, u: Lohnumsatz) => gleichHohe(m, u).find((z) => z.seit !== null && z.bis !== null && z.seit <= u.tag && u.tag <= z.bis);
/** Eine, bei der nur der Betrag dafür spricht; ein Abschlag kommt nie erst nach dem Lohn */
const moegliche = (m: Stand, u: Lohnumsatz) => gleichHohe(m, u).find((z) => z.art !== "abschlag" && (z.seit === null || z.seit <= u.tag));

/** Der Umsatz nennt Überweisungen aus OpenBuch: Er zeigt sie, oder ihr Geld kam zurück; dann hat die Bank sie ausgeführt */
function nachReferenz(monate: readonly Stand[], u: Lohnumsatz): boolean {
  const genannt = (u.refs ?? []).flatMap(({ ref, monat }) =>
    monate.filter((m) => m.id === monat).map((m) => ({ m, z: m.zahlungen.find((x) => x.ref === ref && !x.verbucht) })),
  );
  const [erste] = genannt;
  if (!erste) return false;
  const uebrig = genannt.reduce((bisher, { m, z }) => {
    if (!z) return bisher;
    const teil = Math.min(z.betrag, bisher);
    if (teil > 0) verbuchen(m, z, teil);
    else ersetzen(m, z, { ...z, gefunden: true });
    return bisher - Math.max(teil, 0);
  }, u.betrag);
  if (uebrig !== 0) eintragen(erste.m, uebrig);
  return true;
}

/** Die Bank bucht eine ganze Datei in einer Summe und nennt niemanden */
function alsSammler(monate: readonly Stand[], u: Lohnumsatz): boolean {
  const offene = monate.flatMap((m) => m.zahlungen.filter((z) => z.sammler && !z.verbucht && z.seit !== null && z.seit <= u.tag).map((z) => ({ m, z })));
  const treffer = [...new Set(offene.map(({ z }) => z.sammler))]
    .map((sammler) => offene.filter(({ z }) => z.sammler === sammler))
    .find((posten) => summe(posten.map(({ z }) => z)) === u.betrag);
  for (const { m, z } of treffer ?? []) verbuchen(m, z);
  return treffer !== undefined;
}

/** Der Monat mit dem nächsten Zahltag zuerst */
const nachZahltag = (monate: readonly Stand[], { tag }: Lohnumsatz): Stand[] => {
  const abstand = (m: Stand) => Math.abs(Date.parse(m.zahltag) - Date.parse(tag));
  return monate.toSorted((a, b) => abstand(a) - abstand(b));
};

/** Monate, die der Umsatz genau trifft: mit einer bekannten Zahlung oder als Rest */
const genaue = (monate: readonly Stand[], u: Lohnumsatz) =>
  monate
    .filter((m) => schonFaellig(m, u))
    .flatMap((m) => {
      const z = moegliche(m, u);
      return z || rest(m) === u.betrag ? [{ m, z }] : [];
    });

/** Zahlung an Personen, deren Konto bekannt ist; false, wenn offen bleibt, wer gemeint ist */
function zahlungEintragen(monate: readonly Stand[], u: Lohnumsatz): boolean {
  // Ein Abschlag geht oft weit vor dem Zahltag hinaus, eine Datei manchmal lange danach
  const genau = monate.map((m) => ({ m, z: erwartete(m, u) })).find(({ z }) => z) ?? genaue(monate, u)[0];
  if (genau) {
    if (genau.z) verbuchen(genau.m, genau.z);
    else eintragen(genau.m, u.betrag);
    return true;
  }
  const faellige = monate.filter((m) => schonFaellig(m, u));
  const offene = faellige.filter((m) => rest(m) > 0);
  if (faellige.length === 0 || personenIn(offene) > 1) return false;
  const zuViel = offene.reduce((uebrig, m) => {
    const teil = Math.min(rest(m), uebrig);
    if (teil > 0) eintragen(m, teil);
    return uebrig - teil;
  }, u.betrag);
  if (zuViel > 0) eintragen(offene[0] ?? faellige[0]!, zuViel);
  return true;
}

/** Zurück kommt eine Überzahlung oder eine Überweisung, die nicht ankam */
function rueckzahlungEintragen(monate: readonly Stand[], u: Lohnumsatz): boolean {
  const faellige = monate.filter((m) => schonFaellig(m, u));
  const ziel =
    faellige.find((m) => rest(m) === u.betrag) ??
    faellige.find((m) => rest(m) < u.betrag) ??
    faellige.find((m) => m.zahlungen.some((z) => z.betrag === -u.betrag)) ??
    faellige.find((m) => summe(m.zahlungen) >= -u.betrag) ??
    // Erst zahlte die Person zurück, dann kam auch die Überweisung zurück
    (personenIn(faellige) === 1 ? faellige[0] : undefined);
  if (ziel) eintragen(ziel, u.betrag);
  return ziel !== undefined;
}

/** Niemand sagt, wem der Umsatz gilt: Es zählt nur, was genau passt, und nur, wenn `gleiche` Umsätze für alle reichen, die es sein können */
function unbekanntEintragen(monate: readonly Stand[], u: Lohnumsatz, gleiche: number): boolean {
  if (u.betrag > 0 && alsSammler(monate, u)) return true;
  const passende = genaue(monate, u).map(({ m }) => m);
  const [erster] = genaue(nachZahltag(passende, u), u);
  if (!erster || personenIn(passende) > gleiche) return false;
  if (erster.z) verbuchen(erster.m, erster.z);
  else eintragen(erster.m, u.betrag);
  return true;
}

function auswerten({ soll, zahlungen, ab, person }: Stand, unklare: readonly Lohnumsatz[]): LohnZahlstand {
  const stand = soll - summe(zahlungen);
  const unklar = unklare.find((u) => u.betrag > 0 && schonFaellig({ ab }, u) && (u.personen.length === 0 || u.personen.includes(person)));
  return {
    soll,
    offen: Math.max(stand, 0),
    ueberzahlt: Math.max(-stand, 0),
    ohneDateien: Math.max(soll - summe(zahlungen.filter((z) => z.art !== "datei" || z.verbucht || z.gefunden)), 0),
    gezahlt: Object.fromEntries(ARTEN.map((art) => [art, summe(zahlungen.filter((z) => z.art === art))])) as Record<LohnzahlungArt, Cents>,
    verbucht: summe(zahlungen.filter((z) => z.verbucht)),
    unklar: unklar ? { betrag: unklar.betrag, tag: unklar.tag } : null,
  };
}

/** Je Monat, was zu zahlen und was gezahlt ist; Umsätze ohne Referenz zählen zum Monat mit dem nächsten Zahltag, zuerst wo der Betrag genau passt */
export function lohnZahlstaende(monate: readonly Lohnmonat[], umsaetze: readonly Lohnumsatz[]): LohnZahlstaende {
  const alle = monate.map((m): Stand => ({ ...m, zahlungen: [...m.zahlungen], ab: addDays(m.zahltag, -VOR_DEM_ZAHLTAG) }));
  const ohneReferenz = umsaetze.toSorted((a, b) => a.tag.localeCompare(b.tag)).filter((u) => !nachReferenz(alle, u));
  const unklare = ohneReferenz.filter((u, i) => {
    if (u.personen.length === 0) {
      const gleiche = ohneReferenz.slice(i).filter((x) => x.personen.length === 0 && x.betrag === u.betrag);
      return !unbekanntEintragen(alle, u, gleiche.length);
    }
    const eigene = nachZahltag(
      alle.filter((m) => u.personen.includes(m.person)),
      u,
    );
    return !(u.betrag > 0 ? zahlungEintragen(eigene, u) : rueckzahlungEintragen(eigene, u));
  });
  const staende = new Map(alle.map((m) => [m.id, auswerten(m, unklare)]));
  const zuViel = [...staende.values()].reduce((s, m) => s + Math.max(m.verbucht - m.soll, 0), 0);
  // Zurückgezahlt, ohne dass klar ist, von wem: Im Saldo steht es schon wieder
  const zurueck = unklare.reduce((s, u) => s - Math.min(u.betrag, 0), 0);
  return { staende, ueberzahlt: zuViel - zurueck };
}
