import { words } from "../matching-text.ts";
import { type MatchTransaction, transactionHasReference } from "../matching.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../holidays.ts";
import { gleicheRechnungsnummer, zweckNenntAndereNummer, zweckNenntNummer } from "./rechnungsnummer.ts";

/*
 * Zu welchem Beleg gehört eine Abbuchung? Die eine Regel dafür, gleich ob eine Regel buchen will, jemand von Hand eine Kategorie
 * wählt, eine Rechnung überwiesen oder ein Beleg gebucht wird:
 * - sicher: Sie nennt die Referenz einer Überweisung aus OpenBuch, oder IBAN und Rechnungsnummer des Belegs passen;
 * - wahrscheinlich: IBAN und Betrag passen (auch mit Skonto), sie ist nicht älter als der Beleg, nennt keine andere Rechnung, und
 *   nur eine Rechnung kommt infrage;
 * - mehrdeutig: wie wahrscheinlich, aber mehrere Rechnungen kommen infrage und keine ist mit OpenBuch überwiesen;
 * - sonst nichts.
 * Jede Rechnung bekommt höchstens so viele Abbuchungen, wie sie Zahlungen erwartet, die älteste zuerst: Die Miete für Oktober hält
 * die Rechnung für September nicht auf.
 */

export type BankAbgang = Pick<MatchTransaction, "purpose" | "bankReference" | "endToEndId"> & {
  id: string;
  tag: string;
  /** Positiv, was abging */
  betrag: Cents;
  kontoId: string;
  name: string;
  iban: string | null;
};

export interface BelegZurZahlung {
  id: string;
  /** Rechnungsnummern; leer ohne oder wenn die Nummer vom Vertrag stammt */
  nummern: readonly string[];
  name: string;
  ibans: readonly string[];
  datum: string | null;
  /** Erster Tag, an dem ihn jemand bezahlt haben kann */
  ab: string;
  /** Was ihn auf einmal begleicht, auch mit Skonto; leer, wenn seine Überweisungen ihn schon ganz bezahlen */
  betraege: readonly Cents[];
  /** Mit OpenBuch überwiesen; `gefunden`: Eine Abbuchung nennt die Referenz schon */
  ueberweisungen: readonly { referenz: string; betrag: Cents; kontoId: string; ab: string; gefunden: boolean }[];
}

/** Mehrere Überweisungen, die die Bank als eine Summe abbucht */
export interface Sammelabbuchung {
  kontoId: string;
  summe: Cents;
  ab: string;
  belege: readonly string[];
}

/** Was eine Person zu Abbuchung und Beleg schon gesagt hat */
export interface Antwort {
  abgang: string;
  beleg: string;
  gehoert: boolean;
}

export interface Zugehoerigkeit {
  art: "sicher" | "wahrscheinlich" | "mehrdeutig";
  belege: readonly string[];
  /** Sie bezahlt alle diese Belege zusammen; sonst sind es Ausfertigungen einer Rechnung oder, mehrdeutig, die möglichen */
  zusammen: boolean;
}

/** Eine Zahlung, die zu einer Rechnung noch erwartet wird */
interface Erwartet {
  betraege: readonly Cents[];
  ab: string;
  /** Eine Überweisung aus OpenBuch: nur von ihrem Konto */
  ueberweisung: { kontoId: string; referenz: string } | null;
}

interface Rechnung {
  belege: BelegZurZahlung[];
  ab: string;
  nummern: string[];
  ibans: Set<string>;
  name: Set<string>;
  offen: Erwartet[];
}

const summen = (b: BelegZurZahlung) => [...b.betraege, ...b.ueberweisungen.map((u) => u.betrag)];

/** Zwei Ausfertigungen einer Rechnung: gleiche Nummer, ohne Nummer gleicher Tag, je mit demselben Betrag bei demselben Empfänger */
export function gleicheRechnung(a: BelegZurZahlung, b: BelegZurZahlung): boolean {
  if (!summen(a).some((s) => summen(b).includes(s))) return false;
  if (!a.ibans.some((i) => b.ibans.includes(i)) && ![...words(a.name)].some((w) => words(b.name).has(w))) return false;
  if (a.nummern.length > 0 && b.nummern.length > 0) return a.nummern.some((x) => b.nummern.some((y) => gleicheRechnungsnummer(x, y)));
  return a.datum !== null && a.datum === b.datum;
}

const paarSchluessel = (a: string, b: string) => [a, b].sort().join("|");

/** Ausfertigungen einer Rechnung zusammen; verglichen wird nur, was denselben Betrag hat */
function ausfertigungen(belege: readonly BelegZurZahlung[], verschiedene: ReadonlySet<string>): BelegZurZahlung[][] {
  const gruppen: BelegZurZahlung[][] = [];
  const jeBetrag = new Map<Cents, Set<BelegZurZahlung[]>>();
  for (const b of belege) {
    const infrage = new Set(summen(b).flatMap((s) => [...(jeBetrag.get(s) ?? [])]));
    const dieselbe = [...infrage].find((g) => g.every((x) => !verschiedene.has(paarSchluessel(x.id, b.id))) && g.some((x) => gleicheRechnung(x, b)));
    const gruppe = dieselbe ?? [];
    if (!dieselbe) gruppen.push(gruppe);
    gruppe.push(b);
    for (const s of summen(b)) jeBetrag.set(s, (jeBetrag.get(s) ?? new Set()).add(gruppe));
  }
  return gruppen;
}

function rechnungAus(belege: BelegZurZahlung[]): Rechnung {
  const ueberwiesene = belege.filter((b) => b.ueberweisungen.length > 0);
  // Ist eine Ausfertigung überwiesen, zählt nur noch, was an ihr fehlt; sonst erwarten alle zusammen eine Zahlung
  const rest = ueberwiesene.length > 0 ? ueberwiesene : belege;
  const betraege = [...new Set(rest.flatMap((b) => b.betraege))];
  return {
    belege,
    ab: belege.map((b) => b.ab).sort()[0]!,
    nummern: belege.flatMap((b) => b.nummern),
    ibans: new Set(belege.flatMap((b) => b.ibans)),
    name: new Set(belege.flatMap((b) => [...words(b.name)])),
    offen: [
      ...ueberwiesene.flatMap((b) => b.ueberweisungen.filter((u) => !u.gefunden).map((u) => ({ betraege: [u.betrag], ab: u.ab, ueberweisung: u }))),
      ...(betraege.length > 0 ? [{ betraege, ab: rest.map((b) => b.ab).sort()[0]!, ueberweisung: null }] : []),
    ],
  };
}

/** So lange vor dem Datum am Beleg kann er im Voraus bezahlt sein; davor meint dieselbe Nummer eine andere Rechnung */
const VORKASSE_TAGE = 90;

/** Eine Abbuchung, die eine Überweisung aus OpenBuch nennt, gehört zu dieser und zu keiner anderen */
const nenntReferenz = (a: BankAbgang) => [a.endToEndId, a.bankReference, a.purpose].some((text) => /haben-?[0-9a-f]{8,}/i.test(text ?? ""));

const nennt = (a: BankAbgang, r: Rechnung) => r.nummern.some((n) => zweckNenntNummer(a.purpose, n));
const gleicherName = (a: BankAbgang, r: Rechnung) => [...words(a.name)].some((w) => r.name.has(w));

/** `null`: Die Bank nennt keine IBAN, oder am Beleg ist keine bekannt; dann muss etwas anderes für ihn sprechen */
const ibanPasst = (a: BankAbgang, r: Rechnung): boolean | null => (a.iban === null || r.ibans.size === 0 ? null : r.ibans.has(a.iban));

function erwartete(a: BankAbgang, r: Rechnung): Erwartet | undefined {
  const iban = ibanPasst(a, r);
  if (iban === false) return undefined;
  return r.offen.find((e) => {
    if (!e.betraege.includes(a.betrag) || a.tag < e.ab || (e.ueberweisung !== null && e.ueberweisung.kontoId !== a.kontoId)) return false;
    // Ohne IBAN der Bank spricht die eigene Überweisung vom selben Konto dafür, sonst der Name; ohne IBAN am Beleg Name und Nummer
    return iban === true || (a.iban === null ? e.ueberweisung !== null || gleicherName(a, r) : gleicherName(a, r) && nennt(a, r));
  });
}

const nenntAndere = (a: BankAbgang, r: Rechnung, alle: readonly Rechnung[]) =>
  !nennt(a, r) &&
  (r.nummern.some((n) => zweckNenntAndereNummer(a.purpose, n)) || alle.some((x) => x !== r && a.iban !== null && x.ibans.has(a.iban) && nennt(a, x)));

interface Vorwissen {
  sammler?: readonly Sammelabbuchung[];
  antworten?: readonly Antwort[];
  /** Belege, die gleich aussehen, laut einer Person aber zwei Rechnungen sind */
  verschiedene?: readonly (readonly [string, string])[];
}

/** Zu jeder Abbuchung, die zu einem Beleg gehört oder gehören kann, zu welchem; alle übrigen fehlen */
export function zahlungenZuBelegen(
  abgaenge: readonly BankAbgang[],
  belege: readonly BelegZurZahlung[],
  { sammler = [], antworten = [], verschiedene = [] }: Vorwissen = {},
): Map<string, Zugehoerigkeit> {
  const rechnungen = ausfertigungen(belege, new Set(verschiedene.map(([a, b]) => paarSchluessel(a, b)))).map(rechnungAus);
  const gesagt = new Map(antworten.map((x) => [`${x.abgang}|${x.beleg}`, x.gehoert]));
  const antwort = (a: BankAbgang, beleg: string) => gesagt.get(`${a.id}|${beleg}`);
  const moegliche = (a: BankAbgang) => rechnungen.filter((r) => r.belege.every((b) => antwort(a, b.id) !== false));
  const ids = (r: Rechnung) => r.belege.map((b) => b.id);
  const bezahlt = (r: Rechnung, erwartet: Erwartet | undefined) => {
    r.offen = r.offen.filter((e) => e !== erwartet);
  };

  function ueberReferenz(a: BankAbgang): Zugehoerigkeit | null {
    for (const r of moegliche(a))
      for (const b of r.belege) {
        const u = b.ueberweisungen.find((x) => transactionHasReference(a, x.referenz));
        if (!u) continue;
        bezahlt(
          r,
          r.offen.find((e) => e.ueberweisung?.referenz === u.referenz),
        );
        return { art: "sicher", belege: [b.id, ...ids(r).filter((id) => id !== b.id)], zusammen: false };
      }
    return null;
  }

  function sicher(a: BankAbgang): Zugehoerigkeit | null {
    const bejaht = rechnungen.filter((r) => r.belege.some((b) => antwort(a, b.id)));
    if (bejaht.length === 0 && nenntReferenz(a)) return ueberReferenz(a);
    const genannt = bejaht.length > 0 ? bejaht : moegliche(a).filter((r) => ibanPasst(a, r) === true && nennt(a, r) && a.tag >= addDays(r.ab, -VORKASSE_TAGE));
    // Nennt sie mehrere und eine davon lautet auf genau diesen Betrag, bezahlt sie nur diese
    const genau = genannt.filter((r) => erwartete(a, r));
    const gemeint = bejaht.length === 0 && genau.length === 1 ? genau : genannt;
    for (const r of gemeint) bezahlt(r, erwartete(a, r));
    return gemeint.length === 0 ? null : { art: "sicher", belege: gemeint.flatMap(ids), zusammen: gemeint.length > 1 };
  }

  /** Die Bank bucht eine Datei als eine Summe, ohne IBAN und ohne die einzelnen Referenzen */
  function alsSumme(a: BankAbgang): Zugehoerigkeit | null {
    if (a.iban !== null && rechnungen.some((r) => r.ibans.has(a.iban!))) return null;
    const passend = sammler.filter(
      (s) => s.kontoId === a.kontoId && s.summe === a.betrag && a.tag >= s.ab && s.belege.every((beleg) => antwort(a, beleg) !== false),
    );
    return passend.length === 1 ? { art: "wahrscheinlich", belege: passend[0]!.belege, zusammen: true } : null;
  }

  function wahrscheinlich(a: BankAbgang): Zugehoerigkeit | null {
    const alle = moegliche(a).flatMap((r) => {
      const e = erwartete(a, r);
      return e && !nenntAndere(a, r, rechnungen) ? [{ r, e }] : [];
    });
    // Mit OpenBuch überwiesen geht vor; bei zwei gleichen Überweisungen ist die ältere zuerst abgegangen
    const ueberwiesen = alle.filter(({ e }) => e.ueberweisung !== null).sort((x, y) => x.e.ab.localeCompare(y.e.ab));
    const passend = ueberwiesen.length > 0 ? ueberwiesen.slice(0, 1) : alle;
    const [eine] = passend;
    if (!eine) return alsSumme(a);
    if (passend.length > 1) return { art: "mehrdeutig", belege: passend.flatMap(({ r }) => ids(r)), zusammen: false };
    bezahlt(eine.r, eine.e);
    return { art: "wahrscheinlich", belege: ids(eine.r), zusammen: false };
  }

  const ergebnis = new Map<string, Zugehoerigkeit>();
  // Erst alles, was feststeht: Eine unsichere Abbuchung nähme sonst einer sicheren ihre Rechnung weg
  const reihe = [...abgaenge].sort((x, y) => x.tag.localeCompare(y.tag) || x.id.localeCompare(y.id));
  for (const regel of [sicher, (a: BankAbgang) => (nenntReferenz(a) ? null : wahrscheinlich(a))])
    for (const a of reihe) {
      const treffer = ergebnis.has(a.id) ? null : regel(a);
      if (treffer) ergebnis.set(a.id, treffer);
    }
  return ergebnis;
}
