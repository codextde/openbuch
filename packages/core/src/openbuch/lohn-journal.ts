import type { Bericht, BerichtSpalte, BerichtTabelle, BerichtZeile } from "../bericht.ts";
import { type Bestandteil, JAHRESAUSGLEICH, monatsname, nachDemNetto, pauschaleSteuern } from "../lohnabrechnung/index.ts";
import { VERRECHNUNG } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import type { SvBeitraege } from "../sozialversicherung/index.ts";
import { foerderbetragAus, vorsorgeBeitrag } from "./lohn-vorsorge.ts";

/*
 * Lohnjournal (docs/lohn-journal.md): alle gültigen Abrechnungen eines Monats oder Jahres nebeneinander, vom Brutto zur
 * Auszahlung, dazu was der Betrieb trägt. Jede Zahl steht so in der Abrechnung; der Abgleich hält die Summen gegen das
 * Hauptbuch.
 */

/** Eine festgeschriebene, nicht stornierte Abrechnung (Spalten von `payslips`) mit der Kostenstelle ihres Monats */
export interface JournalAbrechnung {
  personalnummer: number;
  name: string;
  jahr: number;
  monat: number;
  /** Kennung (KOST1); leer ohne */
  kostenstelle: string;
  bestandteile: readonly Bestandteil[];
  brutto: Cents;
  steuerBrutto: Cents;
  svBrutto: Cents;
  lohnsteuer: Cents;
  soli: Cents;
  kirchensteuer: Cents;
  svArbeitnehmer: Cents;
  svArbeitgeber: Cents;
  pauschsteuer: Cents;
  sv: SvBeitraege;
  netto: Cents;
  auszahlung: Cents;
}

/** Vom Brutto zur Auszahlung */
export const JOURNAL_PERSON = {
  brutto: "Brutto",
  steuerBrutto: "Steuerbrutto",
  svBrutto: "SV-Brutto",
  lohnsteuer: "Lohnsteuer",
  soli: "Soli",
  kirchensteuer: "Kirchensteuer",
  kv: "Kranken",
  pv: "Pflege",
  rv: "Rente",
  av: "Arbeitslosen",
  netto: "Netto",
  nachNetto: "Zu- und Abzüge",
  auszahlung: "Auszahlung",
} as const;

/** Was der Betrieb zusätzlich zum Brutto trägt */
export const JOURNAL_BETRIEB = {
  brutto: "Brutto",
  agKv: "Kranken",
  agPv: "Pflege",
  agRv: "Rente",
  agAv: "Arbeitslosen",
  umlagen: "Umlagen",
  pauschsteuer: "Pauschale Steuer",
  zuschuss: "Zuschüsse",
  vorsorge: "Betriebsrente",
  kosten: "Kosten gesamt",
} as const;

export type JournalWerte = Record<keyof typeof JOURNAL_PERSON | keyof typeof JOURNAL_BETRIEB, Cents>;

const LEER = Object.fromEntries([...Object.keys(JOURNAL_PERSON), ...Object.keys(JOURNAL_BETRIEB)].map((k) => [k, 0])) as JournalWerte;

const plus = (a: JournalWerte, b: JournalWerte): JournalWerte =>
  Object.fromEntries((Object.keys(a) as (keyof JournalWerte)[]).map((k) => [k, a[k] + b[k]])) as JournalWerte;

const pauschal = (bestandteile: readonly Bestandteil[]): Cents => {
  const { p25, p30 } = pauschaleSteuern(bestandteile);
  return [p25, p30].reduce((s, p) => s + p.lohnsteuer + p.soli + p.kirchensteuer, 0);
};

export function journalWerte(a: JournalAbrechnung): JournalWerte {
  const { sv } = a;
  const umlagen = sv.umlagen.u1 + sv.umlagen.u2 + sv.umlagen.insolvenzgeld;
  const pauschsteuer = a.pauschsteuer + pauschal(a.bestandteile);
  // Zuschuss zur privaten Kranken- und Pflegeversicherung und zum Versorgungswerk, ausgezahlt mit dem Netto
  const { zuschuss } = nachDemNetto(a);
  // Das Brutto steht nach der Umwandlung da, der Förderbetrag kommt vom Finanzamt zurück
  const vorsorge = vorsorgeBeitrag(a.bestandteile) - foerderbetragAus(a.bestandteile);
  return {
    brutto: a.brutto,
    steuerBrutto: a.steuerBrutto,
    svBrutto: a.svBrutto,
    lohnsteuer: a.lohnsteuer,
    soli: a.soli,
    kirchensteuer: a.kirchensteuer,
    kv: sv.kv.an + sv.kvZusatz.an,
    pv: sv.pv.an,
    rv: sv.rv.an,
    av: sv.av.an,
    netto: a.netto,
    nachNetto: a.auszahlung - a.netto,
    auszahlung: a.auszahlung,
    agKv: sv.kv.ag + sv.kvZusatz.ag,
    agPv: sv.pv.ag,
    agRv: sv.rv.ag,
    agAv: sv.av.ag,
    umlagen,
    pauschsteuer,
    zuschuss,
    vorsorge,
    kosten: a.brutto + (a.svArbeitgeber - a.pauschsteuer) + pauschsteuer + zuschuss + vorsorge,
  };
}

export interface LohnjournalZeile {
  personalnummer: number;
  name: string;
  /** Monate mit Abrechnung im Zeitraum */
  monate: number[];
  werte: JournalWerte;
}

export interface JournalGruppe {
  /** Kennung der Kostenstelle; leer ohne */
  kostenstelle: string;
  zeilen: LohnjournalZeile[];
  summe: JournalWerte;
}

export interface Lohnjournal {
  /** Je Kostenstelle; die ohne steht zuletzt */
  gruppen: JournalGruppe[];
  /** Je Monat mit Abrechnungen */
  monate: { monat: number; personen: number; werte: JournalWerte }[];
  summe: JournalWerte;
  /** Was nach den Abrechnungen als Verbindlichkeit gebucht sein muss */
  verbindlichkeiten: JournalVerbindlichkeiten;
}

export interface JournalVerbindlichkeiten {
  lohn: Cents;
  lohnsteuer: Cents;
  sv: Cents;
}

const summeVon = (werte: readonly JournalWerte[]): JournalWerte => werte.reduce(plus, LEER);

/**
 * Verbindlichkeiten einer Abrechnung, gerechnet ohne den Buchungssatz: Ein Abschlag und der Unterschied aus einer Korrektur stehen
 * schon auf dem Lohnkonto, die Erstattung im Jahresausgleich (§ 42b Abs. 3 Satz 2 EStG) und der Förderbetrag (§ 100 EStG)
 * mindern, was das Finanzamt bekommt.
 */
export function verbindlichkeitenVon(a: JournalAbrechnung): JournalVerbindlichkeiten {
  const posten = (lohnarten: readonly string[]) =>
    a.bestandteile.reduce((s, b) => (b.wirkung === "netto" && lohnarten.includes(b.lohnart ?? "") ? s + b.betrag : s), 0);
  return {
    lohn: a.auszahlung - posten(["abschlag", VERRECHNUNG.korrektur]),
    lohnsteuer: a.lohnsteuer + a.soli + a.kirchensteuer + pauschal(a.bestandteile) - foerderbetragAus(a.bestandteile) - posten([JAHRESAUSGLEICH]),
    sv: a.svArbeitnehmer + a.svArbeitgeber,
  };
}

export function lohnjournal(abrechnungen: readonly JournalAbrechnung[]): Lohnjournal {
  const mitWerten = abrechnungen.map((a) => ({ a, werte: journalWerte(a) }));
  const stellen = [...new Set(abrechnungen.map((a) => a.kostenstelle))].toSorted((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "de")));
  const monate = [...new Set(abrechnungen.map((a) => a.monat))].toSorted((a, b) => a - b);
  return {
    gruppen: stellen.map((kostenstelle) => {
      const eigene = mitWerten.filter(({ a }) => a.kostenstelle === kostenstelle);
      const nummern = [...new Set(eigene.map(({ a }) => a.personalnummer))].toSorted((a, b) => a - b);
      return {
        kostenstelle,
        zeilen: nummern.map((personalnummer) => {
          const seine = eigene.filter(({ a }) => a.personalnummer === personalnummer);
          return {
            personalnummer,
            name: seine.at(-1)!.a.name,
            monate: seine.map(({ a }) => a.monat),
            werte: summeVon(seine.map(({ werte }) => werte)),
          };
        }),
        summe: summeVon(eigene.map(({ werte }) => werte)),
      };
    }),
    monate: monate.map((monat) => {
      const eigene = mitWerten.filter(({ a }) => a.monat === monat);
      return { monat, personen: eigene.length, werte: summeVon(eigene.map(({ werte }) => werte)) };
    }),
    summe: summeVon(mitWerten.map(({ werte }) => werte)),
    verbindlichkeiten: abrechnungen
      .map(verbindlichkeitenVon)
      .reduce((s, v) => ({ lohn: s.lohn + v.lohn, lohnsteuer: s.lohnsteuer + v.lohnsteuer, sv: s.sv + v.sv }), { lohn: 0, lohnsteuer: 0, sv: 0 }),
  };
}

/** Abgleich einer Verbindlichkeit: nach den Abrechnungen und auf dem Konto im Hauptbuch */
export interface JournalAbgleich {
  konto: string;
  name: string;
  abrechnungen: Cents;
  gebucht: Cents;
}

export interface LohnjournalDaten {
  jahr: number;
  /** null für das ganze Jahr */
  monat: number | null;
  firma: string;
  journal: Lohnjournal;
  /** Namen der Kostenstellen je Kennung */
  kostenstellen: Readonly<Record<string, string>>;
  abgleich: readonly JournalAbgleich[];
  /** Wer im Zeitraum noch einen Entwurf hat */
  entwuerfe: readonly string[];
}

export const journalZeitraum = (d: Pick<LohnjournalDaten, "jahr" | "monat">): string => (d.monat === null ? String(d.jahr) : monatsname(d.jahr, d.monat));

export const lohnKostenstelleText = (kennung: string, namen: LohnjournalDaten["kostenstellen"]): string =>
  kennung === "" ? "Ohne Kostenstelle" : `${kennung} ${namen[kennung] ?? ""}`.trim();

function tabelle(titel: string, spalten: Partial<Record<keyof JournalWerte, string>>, d: LohnjournalDaten): BerichtTabelle {
  const felder = Object.keys(spalten) as (keyof JournalWerte)[];
  const zellen = (w: JournalWerte) => felder.map((k) => w[k]);
  const jeStelle = d.journal.gruppen.length > 1;
  // Viele Spalten: so breit, dass auch „Kirchensteuer“ neben der Nachbarin steht
  const breite = (name: string) => (felder.length <= 10 ? "7.5em" : name.length > 10 ? "7.4em" : name.length < 5 ? "5em" : "6em");
  const kopf: BerichtSpalte[] = [{ titel: "Person" }, ...felder.map((k): BerichtSpalte => ({ titel: spalten[k]!, rechts: true, breite: breite(spalten[k]!) }))];
  const zeilen = d.journal.gruppen.flatMap((g): BerichtZeile[] => [
    ...(jeStelle ? [{ art: "gruppe" as const, zellen: [lohnKostenstelleText(g.kostenstelle, d.kostenstellen), ...felder.map(() => null)] }] : []),
    ...g.zeilen.map((z): BerichtZeile => ({ zellen: [`${z.personalnummer} ${z.name}`, ...zellen(z.werte)] })),
    ...(jeStelle ? [{ art: "summe" as const, zellen: ["Summe Kostenstelle", ...zellen(g.summe)] }] : []),
  ]);
  return {
    titel,
    spalten: kopf,
    zeilen: zeilen.length === 0 ? [] : [...zeilen, { art: "summe", zellen: ["Summe", ...zellen(d.journal.summe)] }],
    leer: "Noch nichts festgeschrieben.",
  };
}

/** Das Lohnjournal als Tabelle für PDF und CSV */
export function lohnjournalBericht(d: LohnjournalDaten, stand: string): Bericht {
  const personen = new Set(d.journal.gruppen.flatMap((g) => g.zeilen.map((z) => z.personalnummer))).size;
  return {
    titel: `Lohnjournal ${journalZeitraum(d)}`,
    firma: d.firma,
    kopf: [
      ["Personen", String(personen)],
      ["Stand", stand],
    ],
    tabellen: [
      tabelle("Vom Brutto zur Auszahlung", JOURNAL_PERSON, d),
      tabelle("Was der Betrieb trägt", JOURNAL_BETRIEB, d),
      ...(d.monat === null && d.journal.monate.length > 1
        ? [
            {
              titel: "Je Monat",
              spalten: [
                { titel: "Monat" },
                ...["Personen", "Brutto", "Netto", "Auszahlung", "Kosten gesamt"].map((titel): BerichtSpalte => ({ titel, rechts: true, breite: "9em" })),
              ],
              zeilen: d.journal.monate.map(
                (m): BerichtZeile => ({
                  zellen: [monatsname(d.jahr, m.monat), String(m.personen), m.werte.brutto, m.werte.netto, m.werte.auszahlung, m.werte.kosten],
                }),
              ),
            },
          ]
        : []),
      {
        titel: "Abgleich mit der Buchhaltung",
        spalten: [
          { titel: "Verbindlichkeit" },
          ...["Nach den Abrechnungen", "Gebucht", "Unterschied"].map((titel): BerichtSpalte => ({ titel, rechts: true, breite: "12em" })),
        ],
        zeilen: d.abgleich.map((a): BerichtZeile => ({ zellen: [`${a.konto} ${a.name}`, a.abrechnungen, a.gebucht, a.gebucht - a.abrechnungen] })),
        leer: "Noch nichts gebucht.",
      },
    ],
    hinweise: [
      "Enthalten sind festgeschriebene Abrechnungen ohne die stornierten.",
      "Zu- und Abzüge stehen nach dem Netto: Sachbezüge, Zuschüsse zur privaten Versicherung, Vorschuss, Pfändung und andere.",
      ...(d.entwuerfe.length > 0 ? [`Noch nicht festgeschrieben und deshalb nicht enthalten: ${d.entwuerfe.join(", ")}.`] : []),
    ],
    quer: true,
  };
}
