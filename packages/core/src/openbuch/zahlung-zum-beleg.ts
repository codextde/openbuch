import { words } from "../matching-text.ts";
import { type MatchTransaction, transactionHasReference } from "../matching.ts";
import type { Cents } from "../money.ts";
import { addDays } from "../holidays.ts";
import { gleicheForm, type Nummernform, nummernform, zweckNenntAndereNummer } from "./rechnungsnummer.ts";
import { gemerkt, jeBetrag, nummernsuche, woerter } from "./zahlung-merkmale.ts";

/*
 * Zu welchem Beleg gehört eine Abbuchung? Die eine Regel dafür, gleich ob eine Regel buchen will, jemand von Hand eine Kategorie
 * wählt, eine Rechnung überwiesen oder ein Beleg gebucht wird:
 * - sicher: Sie nennt die Referenz einer Überweisung aus OpenBuch; IBAN oder Gläubiger-ID des Lieferanten und die Rechnungsnummer
 *   passen; oder der Lieferant zieht mit seiner bekannten Gläubiger-ID genau diesen Betrag ein;
 * - wahrscheinlich: Der Betrag passt (auch mit Skonto) und dazu die Rechnungsnummer, die IBAN oder, um die Fälligkeit herum, der
 *   Name, auch im Verwendungszweck eines Zahlungsdienstes. Sie nennt keine andere Rechnung, und nur eine kommt infrage. Eine andere
 *   IBAN schließt nichts aus;
 * - mehrdeutig: wie wahrscheinlich, aber mehrere Rechnungen kommen infrage und keine ist mit OpenBuch überwiesen;
 * - doppelt: Sie nennt eine Rechnung dieses Lieferanten, die über denselben Betrag schon bezahlt ist, und kommt kurz nach einer
 *   gleichen Zahlung oder in der Frist dieser Rechnung. Miete, Abschlag und Versicherung nennen jeden Monat dieselbe Nummer;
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
  /** Bei einer Lastschrift, wer einzieht */
  glaeubiger?: string | null;
  /** Sie füllt ein eigenes Konto bei einem Zahlungsdienst auf: Den Kauf bezahlt erst die Buchung dort */
  eigenerDienst?: boolean;
};

export interface BelegZurZahlung {
  id: string;
  /** Rechnungsnummern; leer ohne oder wenn die Nummer vom Vertrag stammt */
  nummern: readonly string[];
  name: string;
  ibans: readonly string[];
  /** Gläubiger-IDs, mit denen dieser Lieferant schon eingezogen hat */
  glaeubiger?: readonly string[];
  datum: string | null;
  /** Erster Tag, an dem ihn jemand bezahlt haben kann */
  ab: string;
  /** Letzter Tag, an dem gleicher Name und Betrag allein noch für ihn sprechen; danach ist es eher die nächste Rechnung */
  bis?: string;
  /** Letzter Tag, an dem der Lieferant diese eine Rechnung selbst noch einziehen dürfte; danach ist dieselbe Nummer die nächste Rate */
  frist?: string;
  /** Er gilt für mehrere Monate, oder ein Dauerbeleg steht dafür: Seine Nummer kommt immer wieder */
  laufend?: boolean;
  /** Was ihn auf einmal begleicht, auch mit Skonto; leer, wenn seine Überweisungen ihn schon ganz bezahlen */
  betraege: readonly Cents[];
  /** Mit OpenBuch überwiesen; `gefunden`: Eine Abbuchung nennt die Referenz schon */
  ueberweisungen: readonly { referenz: string; betrag: Cents; kontoId: string; ab: string; gefunden: boolean }[];
  /** Nur wenn er ganz bezahlt ist: womit */
  bezahlt?: readonly Zahlung[];
}

interface Zahlung {
  tag: string;
  betrag: Cents;
  /** Die Abbuchung dazu; fehlt, wenn er nicht über die Bank bezahlt ist */
  abgang?: string;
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
  art: "sicher" | "wahrscheinlich" | "mehrdeutig" | "doppelt";
  belege: readonly string[];
  /** Sie bezahlt alle diese Belege zusammen; sonst sind es Ausfertigungen einer Rechnung oder, mehrdeutig, die möglichen */
  zusammen: boolean;
  /** Bei doppelt: seit wann die Rechnung bezahlt ist */
  bezahltAm?: string;
}

/** Eine Zahlung, die zu einer Rechnung noch erwartet wird */
interface Erwartet {
  betraege: readonly Cents[];
  ab: string;
  /** Eine Überweisung aus OpenBuch: nur von ihrem Konto */
  ueberweisung: { kontoId: string; referenz: string } | null;
}

interface Rechnung {
  nr: number;
  belege: BelegZurZahlung[];
  ab: string;
  bis: string | undefined;
  frist: string | undefined;
  laufend: boolean;
  nummern: string[];
  ibans: Set<string>;
  glaeubiger: Set<string>;
  namen: Set<string>[];
  offen: Erwartet[];
  /** Zahlungen, die sie ganz oder zusammen mit den übrigen beglichen haben */
  bezahlt: Zahlung[];
}

const summen = (b: BelegZurZahlung) => [...b.betraege, ...b.ueberweisungen.map((u) => u.betrag), ...(b.bezahlt ?? []).map((z) => z.betrag)];

const mitNummern = new WeakMap<BelegZurZahlung, { formen: readonly Nummernform[]; name: ReadonlySet<string> }>();
function zerlegt(b: BelegZurZahlung) {
  const da = mitNummern.get(b) ?? { formen: b.nummern.map(nummernform), name: words(b.name) };
  mitNummern.set(b, da);
  return da;
}

/** Zwei Ausfertigungen einer Rechnung: gleiche Nummer, ohne Nummer gleicher Tag, je mit demselben Betrag bei demselben Empfänger */
export function gleicheRechnung(a: BelegZurZahlung, b: BelegZurZahlung): boolean {
  if (!summen(a).some((s) => summen(b).includes(s))) return false;
  const [eine, andere] = [zerlegt(a), zerlegt(b)];
  if (!a.ibans.some((i) => b.ibans.includes(i)) && ![...eine.name].some((w) => andere.name.has(w))) return false;
  if (a.nummern.length > 0 && b.nummern.length > 0) return eine.formen.some((x) => andere.formen.some((y) => gleicheForm(x, y)));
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

const spaetester = (tage: readonly (string | undefined)[]) =>
  tage
    .flatMap((tag) => tag ?? [])
    .sort()
    .at(-1);

function rechnungAus(belege: BelegZurZahlung[], nr: number): Rechnung {
  const ueberwiesene = belege.filter((b) => b.ueberweisungen.length > 0);
  // Ist eine Ausfertigung überwiesen, zählt nur noch, was an ihr fehlt; sonst erwarten alle zusammen eine Zahlung
  const rest = ueberwiesene.length > 0 ? ueberwiesene : belege;
  const betraege = [...new Set(rest.flatMap((b) => b.betraege))];
  const bezahlt = belege.flatMap((b) => b.bezahlt ?? []);
  return {
    nr,
    belege,
    ab: belege.map((b) => b.ab).sort()[0]!,
    bis: spaetester(belege.map((b) => b.bis)),
    frist: spaetester(belege.map((b) => b.frist)),
    laufend: belege.some((b) => b.laufend),
    nummern: belege.flatMap((b) => b.nummern),
    ibans: new Set(belege.flatMap((b) => b.ibans)),
    glaeubiger: new Set(belege.flatMap((b) => b.glaeubiger ?? [])),
    namen: belege.map((b) => woerter(b.name)),
    // Ist eine Ausfertigung bezahlt, ist es die Rechnung
    offen:
      bezahlt.length > 0
        ? []
        : [
            ...ueberwiesene.flatMap((b) => b.ueberweisungen.filter((u) => !u.gefunden).map((u) => ({ betraege: [u.betrag], ab: u.ab, ueberweisung: u }))),
            ...(betraege.length > 0 ? [{ betraege, ab: rest.map((b) => b.ab).sort()[0]!, ueberweisung: null }] : []),
          ],
    bezahlt,
  };
}

/** So lange vor dem Datum am Beleg kann er im Voraus bezahlt sein; davor meint dieselbe Nummer eine andere Rechnung */
const VORKASSE_TAGE = 90;
/** Zwei Monatsraten liegen auch über Wochenenden und Feiertage nie näher beieinander */
const MONATSRATE_TAGE = 25;
const nahBei = (a: string, b: string) => a < addDays(b, MONATSRATE_TAGE) && b < addDays(a, MONATSRATE_TAGE);
const monat = (tag: string) => tag.slice(0, 7);

/** Eine Abbuchung, die eine Überweisung aus OpenBuch nennt, gehört zu dieser und zu keiner anderen */
const nenntReferenz = (a: BankAbgang) => [a.endToEndId, a.bankReference, a.purpose].some((text) => /haben-?[0-9a-f]{8,}/i.test(text ?? ""));

/** Eine Abbuchung mit dem, was ihre Texte sagen */
interface Abgang extends BankAbgang {
  namen: ReadonlySet<string>;
  zweck: ReadonlySet<string>;
  haendler: ReadonlySet<string>;
  /** Rechnungen, deren Nummer sie nennt */
  genannte: ReadonlySet<Rechnung>;
}

const nennt = (a: Abgang, r: Rechnung) => a.genannte.has(r);

const enthaelt = (viele: ReadonlySet<string>, wenige: ReadonlySet<string>) => wenige.size > 0 && [...wenige].every((w) => viele.has(w));

/** „Telekom“ ist die Telekom Deutschland GmbH, die Stadtwerke Nord sind nicht die Stadtwerke Süd */
const gleicherName = (a: Abgang, r: Rechnung) => r.namen.some((n) => enthaelt(n, a.namen) || enthaelt(a.namen, n));

/** Was Lieferanten an ihren Namen hängen und ein Zahlungsdienst weglässt */
const ZUSAETZE = new Set("limited pty llc corp corporation sarl gbr deutschland germany europe ireland international".split(" "));

/** Ein Zahlungsdienst zieht ein und nennt den Lieferanten im Zweck: „Ihr Einkauf bei Canva“, „CANVA* 4711“ */
const ohneZusaetze = (name: ReadonlySet<string>) => new Set([...name].filter((w) => !ZUSAETZE.has(w)));
const nameImZweck = (a: Abgang, r: Rechnung) => r.namen.some((n) => enthaelt(a.zweck, ohneZusaetze(n)) || enthaelt(n, a.haendler));
const haendlerAus = (zweck: string) => new Set([...woerter(/\bbei\s+([^,]+)/i.exec(zweck)?.[1] ?? "")].filter((w) => !/\d/.test(w)));

/** `null`: Die Bank nennt keine IBAN, oder am Beleg ist keine bekannt */
const ibanPasst = (a: Abgang, r: Rechnung): boolean | null => (a.iban === null || r.ibans.size === 0 ? null : r.ibans.has(a.iban));
const ziehtEin = (a: Abgang, r: Rechnung) => !!a.glaeubiger && r.glaeubiger.has(a.glaeubiger);
/** Das Geld ging nachweislich an diesen Lieferanten */
const anLieferant = (a: Abgang, r: Rechnung) => ibanPasst(a, r) === true || ziehtEin(a, r);
const fuerLieferant = (a: Abgang, r: Rechnung) => anLieferant(a, r) || gleicherName(a, r) || (!a.eigenerDienst && nameImZweck(a, r));

type Grund = "nummer" | "konto" | "name";

/** Was außer dem Betrag dafür spricht, dass die Abbuchung diese Zahlung ist; der stärkste Grund, sonst `null` */
function grundFuer(a: Abgang, r: Rechnung, e: Erwartet): Grund | null {
  if (a.eigenerDienst && !fuerLieferant(a, r)) return null;
  if (nennt(a, r) && a.tag >= (e.ueberweisung ? e.ab : addDays(e.ab, -VORKASSE_TAGE))) return "nummer";
  if (a.tag < e.ab) return null;
  // Ohne IBAN der Bank spricht die eigene Überweisung vom selben Konto dafür
  if (anLieferant(a, r) || (a.iban === null && e.ueberweisung !== null)) return "konto";
  return fuerLieferant(a, r) && (r.bis === undefined || a.tag <= r.bis) ? "name" : null;
}

function erwartete(a: Abgang, r: Rechnung): { e: Erwartet; grund: Grund } | null {
  for (const e of r.offen) {
    if (!e.betraege.includes(a.betrag) || (e.ueberweisung !== null && e.ueberweisung.kontoId !== a.kontoId)) continue;
    const grund = grundFuer(a, r, e);
    if (grund) return { e, grund };
  }
  return null;
}

const nenntAndere = (a: Abgang, r: Rechnung) =>
  !nennt(a, r) && ([...a.genannte].some((x) => anLieferant(a, x) || gleicherName(a, x)) || r.nummern.some((n) => zweckNenntAndereNummer(a.purpose, n)));

const ids = (r: Rechnung) => r.belege.map((b) => b.id);
const zuletzt = (r: Rechnung) => spaetester(r.bezahlt.map((z) => z.tag))!;
/** Schon vor diesen Abbuchungen bezahlt: Es kommt keine mehr */
const beglichen = (r: Rechnung) => r.belege.some((b) => b.bezahlt?.length);

interface Vorwissen {
  sammler?: readonly Sammelabbuchung[];
  antworten?: readonly Antwort[];
  /** Belege, die gleich aussehen, laut einer Person aber zwei Rechnungen sind */
  verschiedene?: readonly (readonly [string, string])[];
  /** Weitere Abbuchungen über dieselben Beträge, gleich wie sie gebucht sind: Neben ihnen zeigt sich, ob eine Nummer immer wieder kommt */
  daneben?: readonly BankAbgang[];
}

/** Zu jeder Abbuchung, die zu einem Beleg gehört oder gehören kann, zu welchem; alle übrigen fehlen */
export function zahlungenZuBelegen(
  abgaenge: readonly BankAbgang[],
  belege: readonly BelegZurZahlung[],
  { sammler = [], antworten = [], verschiedene = [], daneben = [] }: Vorwissen = {},
): Map<string, Zugehoerigkeit> {
  const rechnungen = ausfertigungen(belege, new Set(verschiedene.map(([a, b]) => paarSchluessel(a, b)))).map(rechnungAus);
  const genannteIn = gemerkt(nummernsuche(rechnungen, (r) => r.nummern));
  const abgang = (a: BankAbgang): Abgang => ({
    ...a,
    namen: woerter(a.name),
    zweck: woerter(a.purpose),
    haendler: haendlerAus(a.purpose),
    genannte: genannteIn(a.purpose),
  });
  const gesagt = new Map(antworten.map((x) => [`${x.abgang}|${x.beleg}`, x.gehoert]));
  const beantwortet = new Set(antworten.map((x) => x.abgang));
  const antwort = (a: BankAbgang, beleg: string) => gesagt.get(`${a.id}|${beleg}`);
  const gefragte = abgaenge.map(abgang);
  const alle = [...new Map([...daneben.map(abgang), ...gefragte].map((a) => [a.id, a])).values()];
  const [gefragteJeBetrag, alleJeBetrag] = [gefragte, alle].map((liste) => jeBetrag(liste, (a) => [a.betrag]));
  const verneint = (a: BankAbgang, r: Rechnung) => beantwortet.has(a.id) && r.belege.some((b) => antwort(a, b.id) === false);
  const rechnungenJeBetrag = jeBetrag(rechnungen, (r) => [...r.offen.flatMap((e) => e.betraege), ...r.bezahlt.map((z) => z.betrag)]);
  /** Nur mit dem Betrag oder der Nummer kann eine Rechnung gemeint sein, außer über die Referenz einer Überweisung */
  const infrage = gemerkt((a: Abgang) => [...new Set([...(rechnungenJeBetrag.get(a.betrag) ?? []), ...a.genannte])].sort((x, y) => x.nr - y.nr));
  const moegliche = (a: Abgang) => infrage(a).filter((r) => !verneint(a, r));
  /** Dieselbe Nummer und derselbe Betrag noch einmal */
  const gleicheWie = (a: Abgang, r: Rechnung, unter: ReadonlyMap<Cents, Abgang[]>) =>
    (unter.get(a.betrag) ?? []).filter((x) => x.id !== a.id && nennt(x, r) && fuerLieferant(x, r));
  /** Vor dem Beleg, und danach kam eine gleiche: Dann ist sie nicht im Voraus bezahlt, sondern die Miete eines früheren Monats */
  const schonFrueher = (a: Abgang, r: Rechnung) =>
    a.tag < r.ab &&
    r.offen.some((e) => e.betraege.includes(a.betrag)) &&
    nennt(a, r) &&
    gleicheWie(a, r, gefragteJeBetrag!).some((x) => x.tag >= r.ab && !verneint(x, r));
  const offene = (a: Abgang) => moegliche(a).filter((r) => !schonFrueher(a, r));
  const bezahlt = (a: BankAbgang, r: Rechnung, erwartet: Erwartet | undefined) => {
    if (!erwartet) return;
    r.offen = r.offen.filter((e) => e !== erwartet);
    // Ein vorbereiteter Teil oder der Betrag mit Skonto sagt noch nicht, dass nichts mehr kommt
    if (a.betrag === Math.max(...erwartet.betraege)) r.bezahlt.push({ tag: a.tag, betrag: a.betrag, abgang: a.id });
  };

  function bejaht(a: Abgang): Zugehoerigkeit | null {
    if (!beantwortet.has(a.id)) return null;
    const genannt = rechnungen.filter((r) => r.belege.some((b) => antwort(a, b.id)));
    for (const r of genannt) bezahlt(a, r, erwartete(a, r)?.e);
    return genannt.length === 0 ? null : { art: "sicher", belege: genannt.flatMap(ids), zusammen: genannt.length > 1 };
  }

  function ueberReferenz(a: Abgang): Zugehoerigkeit | null {
    if (!nenntReferenz(a)) return null;
    for (const r of rechnungen.filter((x) => !verneint(a, x)))
      for (const b of r.belege) {
        const u = b.ueberweisungen.find((x) => transactionHasReference(a, x.referenz));
        if (!u) continue;
        const belege = [b.id, ...ids(r).filter((id) => id !== b.id)];
        if (beglichen(r)) return { art: "doppelt", belege, zusammen: false, bezahltAm: zuletzt(r) };
        bezahlt(
          a,
          r,
          r.offen.find((e) => e.ueberweisung?.referenz === u.referenz),
        );
        return { art: "sicher", belege, zusammen: false };
      }
    return null;
  }

  /** Sie nennt eine Rechnung, von der nichts mehr offen ist und die schon einmal mit diesem Betrag bezahlt wurde */
  const nochEinmal = (a: Abgang, r: Rechnung) =>
    r.offen.length === 0 && r.bezahlt.some((z) => z.betrag === a.betrag) && a.tag >= addDays(r.ab, -VORKASSE_TAGE) && nennt(a, r) && fuerLieferant(a, r);

  /** Seit wann die Rechnung bezahlt ist, wenn diese Abbuchung zu viel ist; `null`: Sie ist die nächste Rate unter derselben Nummer */
  function bezahltSeit(a: Abgang, r: Rechnung): string | null {
    const gleiche = gleicheWie(a, r, alleJeBetrag!).filter((x) => !r.bezahlt.some((z) => z.abgang === x.id));
    // Eine Person hat zu dieser Nummer schon gesagt, dass sie nicht nur diese Rechnung meint
    if (gleiche.some((x) => verneint(x, r))) return null;
    if (r.bezahlt.some((z) => nahBei(a.tag, z.tag))) return zuletzt(r);
    const kurzDavor = gleiche.filter((x) => (x.tag === a.tag ? x.id < a.id : x.tag < a.tag) && nahBei(x.tag, a.tag));
    if (kurzDavor.length > 0) return spaetester(kurzDavor.map((x) => x.tag))!;
    if (r.laufend || gleiche.some((x) => monat(x.tag) !== monat(a.tag))) return null;
    const inDerFrist = a.tag >= r.ab && r.frist !== undefined && a.tag <= r.frist;
    return inDerFrist || r.bezahlt.some((z) => monat(z.tag) === monat(a.tag)) ? zuletzt(r) : null;
  }

  function doppelt(a: Abgang): Zugehoerigkeit | null {
    if (nenntReferenz(a)) return null;
    for (const r of moegliche(a)) {
      const bezahltAm = nochEinmal(a, r) ? bezahltSeit(a, r) : null;
      if (bezahltAm !== null) return { art: "doppelt", belege: ids(r), zusammen: false, bezahltAm };
    }
    return null;
  }

  function sicher(a: Abgang): Zugehoerigkeit | null {
    if (nenntReferenz(a)) return null;
    const genannt = offene(a).filter((r) => nennt(a, r) && !beglichen(r) && !nochEinmal(a, r) && anLieferant(a, r) && a.tag >= addDays(r.ab, -VORKASSE_TAGE));
    // Nennt sie mehrere und eine davon lautet auf genau diesen Betrag, bezahlt sie nur diese
    const genau = genannt.filter((r) => erwartete(a, r));
    const gemeint = genau.length === 1 ? genau : genannt;
    for (const r of gemeint) bezahlt(a, r, erwartete(a, r)?.e);
    if (gemeint.length > 0) return { art: "sicher", belege: gemeint.flatMap(ids), zusammen: gemeint.length > 1 };
    // Der Lieferant zieht selbst ein; über einen Zahlungsdienst zögen auch andere mit derselben Kennung ein
    const einzug = a.glaeubiger ? offene(a).filter((r) => ziehtEin(a, r) && gleicherName(a, r) && erwartete(a, r) && !nenntAndere(a, r)) : [];
    if (einzug.length !== 1) return null;
    bezahlt(a, einzug[0]!, erwartete(a, einzug[0]!)?.e);
    return { art: "sicher", belege: ids(einzug[0]!), zusammen: false };
  }

  /** Die Bank bucht eine Datei als eine Summe, ohne IBAN und ohne die einzelnen Referenzen */
  function alsSumme(a: BankAbgang): Zugehoerigkeit | null {
    if (sammler.length === 0 || (a.iban !== null && rechnungen.some((r) => r.ibans.has(a.iban!)))) return null;
    const passend = sammler.filter(
      (s) => s.kontoId === a.kontoId && s.summe === a.betrag && a.tag >= s.ab && s.belege.every((beleg) => antwort(a, beleg) !== false),
    );
    return passend.length === 1 ? { art: "wahrscheinlich", belege: passend[0]!.belege, zusammen: true } : null;
  }

  function wahrscheinlich(a: Abgang): Zugehoerigkeit | null {
    if (nenntReferenz(a)) return null;
    const passende = offene(a).flatMap((r) => {
      const gefunden = erwartete(a, r);
      return gefunden && !nenntAndere(a, r) ? [{ r, ...gefunden }] : [];
    });
    const staerkste = ((["nummer", "konto", "name"] as const).find((grund) => passende.some((x) => x.grund === grund)) ?? "name") satisfies Grund;
    // Nennt sie eine Nummer, zählt nur diese; geht sie an eine bekannte IBAN, keine Rechnung mit einer anderen
    const infrage = passende.filter((x) =>
      staerkste === "nummer" ? x.grund === "nummer" : staerkste === "name" || ibanPasst(a, x.r) !== false || ziehtEin(a, x.r),
    );
    // Mit OpenBuch überwiesen geht vor; bei zwei gleichen Überweisungen ist die ältere zuerst abgegangen
    const ueberwiesen = infrage.filter(({ r, e }) => e.ueberweisung !== null && ibanPasst(a, r) !== false).sort((x, y) => x.e.ab.localeCompare(y.e.ab));
    const passend = ueberwiesen.length > 0 ? ueberwiesen.slice(0, 1) : infrage;
    const [eine] = passend;
    if (!eine) return alsSumme(a);
    if (passend.length > 1) return { art: "mehrdeutig", belege: passend.flatMap(({ r }) => ids(r)), zusammen: false };
    bezahlt(a, eine.r, eine.e);
    return { art: "wahrscheinlich", belege: ids(eine.r), zusammen: false };
  }

  const ergebnis = new Map<string, Zugehoerigkeit>();
  // Erst alles, was feststeht: Eine unsichere Abbuchung nähme sonst einer sicheren ihre Rechnung weg
  const reihe = gefragte.toSorted((x, y) => x.tag.localeCompare(y.tag) || x.id.localeCompare(y.id));
  for (const regel of [bejaht, ueberReferenz, (a: Abgang) => doppelt(a) ?? sicher(a), (a: Abgang) => wahrscheinlich(a) ?? doppelt(a)])
    for (const a of reihe) {
      const treffer = ergebnis.has(a.id) ? null : regel(a);
      if (treffer) ergebnis.set(a.id, treffer);
    }
  return ergebnis;
}
