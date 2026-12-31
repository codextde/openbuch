import {
  ACCOUNTS,
  bwaKumuliertText,
  bwaZeitraumText,
  type Cents,
  ergebnisOhneUst,
  FORM43_KOSTEN,
  form43,
  type Form43Anteil,
  type Form43Werte,
  imZeitraum,
  istUstVerrechnung,
  jahreVon,
  type Kontenrahmen,
  type WirtschaftsjahrEinstellung,
  type Zeitraum,
} from "@haben/core";
import { and, eq, exists, inArray, lte, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { anteile } from "./bwa.ts";
import type { BwaAnsichtSpalte, BwaAnsichtZeile } from "./bwa-ansichten.ts";
import { type BuchungsErfolg, erfolgJeBuchung } from "./journal-erfolg.ts";

/*
 * Überleitung bei EÜR (AU-036 bis AU-040): Erlöse und Kosten nach dem Tag der Leistung, dann was davon im Zeitraum nicht bezahlt ist
 * und was für Leistungen anderer Zeiträume gezahlt wurde. Das Ergebnis ist das der Form 43 nach Zufluss und Abfluss (§ 11 EStG).
 */

/** Unterschied zwischen Leistung und Zahlung; `uebrig` ohne gemeinsamen Vorgang, etwa Löhne und ihre Zahlung */
interface Seite {
  leistung: Cents;
  offen: Cents;
  andere: Cents;
  uebrig: Cents;
  zahlung: Cents;
}

type Paar = { leistung: Cents; zahlung: Cents };

/** Je Vorgang, was die Leistung und was die Zahlung im Zeitraum ausmacht; gemeinsam ist der kleinere Betrag mit gleichem Vorzeichen */
export function ueberleitung(vorgaenge: ReadonlyMap<string, Paar>): Seite {
  const s: Seite = { leistung: 0, offen: 0, andere: 0, uebrig: 0, zahlung: 0 };
  for (const [vorgang, { leistung, zahlung }] of vorgaenge) {
    s.leistung += leistung;
    s.zahlung += zahlung;
    const beide = leistung !== 0 && zahlung !== 0;
    if (!beide && !/^(rechnung|beleg):/.test(vorgang)) {
      s.uebrig += zahlung - leistung;
      continue;
    }
    const gemeinsam = Math.sign(leistung) === Math.sign(zahlung) ? Math.sign(leistung) * Math.min(Math.abs(leistung), Math.abs(zahlung)) : 0;
    s.offen += leistung - gemeinsam;
    s.andere += zahlung - gemeinsam;
  }
  return s;
}

const vorgangVon = ({ quelle: { rechnungId, belegId, anlage, buchungId } }: Form43Anteil) =>
  anlage ? `anlage:${anlage.id}` : rechnungId ? `rechnung:${rechnungId}` : belegId ? `beleg:${belegId}` : `buchung:${buchungId}`;

const ERLOESE: ReadonlySet<string> = new Set(["erloese", "sonstigeErloese"]);
const AUFWAND: ReadonlySet<string> = new Set([...FORM43_KOSTEN, "buchwertAnlagenabgang", "sonstigeAufwendungen"]);

function seite(erfolg: readonly BuchungsErfolg[], alle: readonly Form43Anteil[], z: Zeitraum, feld: "ertrag" | "aufwand", zeilen: ReadonlySet<string>): Seite {
  const je = new Map<string, Paar>();
  const paar = (vorgang: string) => je.get(vorgang) ?? je.set(vorgang, { leistung: 0, zahlung: 0 }).get(vorgang)!;
  for (const e of erfolg) if (imZeitraum(z, e.tag)) paar(e.vorgang).leistung += e[feld];
  for (const a of alle) if (zeilen.has(a.zeile) && imZeitraum(z, a.datum)) paar(vorgangVon(a)).zahlung += a.betrag;
  return ueberleitung(je);
}

const UST_KONTEN = (["SKR03", "SKR04"] as const).map((kr) => ({
  kr,
  faellig: [...Object.values<string>(ACCOUNTS[kr].ust), ACCOUNTS[kr].andererSatz.ust],
  nichtFaellig: [...Object.values<string>(ACCOUNTS[kr].ustNichtFaellig), ACCOUNTS[kr].andererSatz.ustNichtFaellig],
}));

/** Umsatzsteuer aus dem Journal: im Zeitraum fällig geworden und am Ende noch nicht fällig (§ 13 Abs. 1 Nr. 1 b, § 20 UStG) */
async function umsatzsteuer(z: Zeitraum, q: Db | Tx): Promise<{ faellig: Cents; nichtFaellig: Cents }> {
  const { journalEntries: e, journalLines: l } = schema;
  const andere = alias(l, "andere");
  const rows = await q
    .select({
      buchung: e.id,
      datum: e.date,
      kontenrahmen: e.kontenrahmen,
      konto: l.account,
      quelle: e.sourceType,
      saldo: sql<string>`sum(${l.credit} - ${l.debit})`,
    })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(
      and(
        lte(e.date, z.bis),
        exists(
          q
            .select({ eins: sql`1` })
            .from(andere)
            .where(
              and(
                eq(andere.entryId, e.id),
                or(...UST_KONTEN.map((k) => and(eq(e.kontenrahmen, k.kr), inArray(andere.account, [...k.faellig, ...k.nichtFaellig])))),
              ),
            ),
        ),
        ne(e.sourceType, "eroeffnung"),
      ),
    )
    .groupBy(e.id, l.account);
  const je = new Map<string, typeof rows>();
  for (const r of rows) je.set(r.buchung, [...(je.get(r.buchung) ?? []), r]);
  // let: Summe über die Buchungen
  let faellig = 0;
  // let: Summe über die Buchungen
  let nichtFaellig = 0;
  for (const zeilen of je.values()) {
    const { kontenrahmen, datum } = zeilen[0]!;
    const konten = UST_KONTEN.find((k) => k.kr === kontenrahmen)!;
    const summe = (auswahl: readonly string[]) => zeilen.reduce((s, r) => (auswahl.includes(r.konto) ? s + Number(r.saldo) : s), 0);
    nichtFaellig += summe(konten.nichtFaellig);
    if (
      imZeitraum(z, datum) &&
      !istUstVerrechnung(
        kontenrahmen as Kontenrahmen,
        zeilen.map((r) => ({ account: r.konto })),
      )
    )
      faellig += summe(konten.faellig);
  }
  return { faellig, nichtFaellig };
}

export async function leistungUndZahlung(
  zeitraeume: readonly [Zeitraum, Zeitraum],
  einstellung: WirtschaftsjahrEinstellung,
  q: Db | Tx,
): Promise<{ spalten: BwaAnsichtSpalte[]; zeilen: BwaAnsichtZeile[]; ust: BwaAnsichtZeile[]; hinweise: string[] }> {
  const [, kum] = zeitraeume;
  const jahre = jahreVon(kum, einstellung);
  const alle = await anteile(zeitraeume, q);
  const erfolg = await erfolgJeBuchung(kum, "leistung", jahre);
  const spaltenWerte: { w: Form43Werte; ein: Seite; aus: Seite; ust: { faellig: Cents; nichtFaellig: Cents } }[] = [];
  for (const z of zeitraeume)
    spaltenWerte.push({
      w: form43(alle, z),
      ein: seite(erfolg, alle, z, "ertrag", ERLOESE),
      aus: seite(erfolg, alle, z, "aufwand", AUFWAND),
      ust: await umsatzsteuer(z, q),
    });
  type Wert = (s: (typeof spaltenWerte)[number]) => Cents;
  const zeile = (key: string, label: string, wert: Wert, art: BwaAnsichtZeile["art"] = "zeile"): BwaAnsichtZeile => ({
    key,
    label,
    art,
    werte: spaltenWerte.map(wert),
  });
  const block = (key: "ein" | "aus", name: string): BwaAnsichtZeile[] => [
    zeile(`${key}Leistung`, `${name} nach Tag der Leistung`, (s) => s[key].leistung, "summe"),
    zeile(`${key}Offen`, "im Zeitraum nicht bezahlt", (s) => 0 - s[key].offen),
    zeile(`${key}Andere`, "bezahlt für Leistungen anderer Zeiträume", (s) => s[key].andere),
    zeile(`${key}Uebrig`, "übrige Unterschiede", (s) => s[key].uebrig),
    zeile(`${key}Zahlung`, `${name} nach Zahlung`, (s) => s[key].zahlung, "summe"),
  ];
  return {
    spalten: [
      { titel: bwaZeitraumText(zeitraeume[0], true), art: "betrag", zeitraum: zeitraeume[0] },
      { titel: bwaKumuliertText(kum), art: "betrag", zeitraum: kum },
    ],
    zeilen: [
      ...block("ein", "Erlöse"),
      ...block("aus", "Kosten"),
      zeile("ergebnisLeistung", "Ergebnis nach Tag der Leistung, ohne Umsatzsteuer", (s) => s.ein.leistung - s.aus.leistung, "summe"),
      zeile("ergebnisZahlung", "Ergebnis nach Zahlung, ohne Umsatzsteuer", ({ w }) => ergebnisOhneUst(w), "summe"),
      zeile("ustEin", "Umsatzsteuer eingenommen und erstattet", ({ w }) => w.umsatzsteuer + w.ustErstattung),
      zeile("ustAus", "Vorsteuer und Umsatzsteuer gezahlt", ({ w }) => 0 - w.vorsteuer - w.ustZahlung),
      zeile("ergebnis", "Vorläufiges betriebswirtschaftliches Ergebnis", ({ w }) => w.ergebnis, "ergebnis"),
      zeile("nichtAbziehbar", "+ nicht abziehbare Ausgaben (Bewirtung 30 %, Geschenke, Barzahlungen, Gewerbesteuer)", ({ w }) => w.nichtAbziehbar),
      zeile("gewinnEuer", "Gewinn laut EÜR", ({ w }) => w.gewinnEuer, "ergebnis"),
    ],
    ust: [
      zeile("ustFaellig", "im Zeitraum fällig geworden", (s) => s.ust.faellig),
      zeile("ustNichtFaellig", "am Ende noch nicht fällig, weil die Zahlung fehlt", (s) => s.ust.nichtFaellig),
    ],
    hinweise: [
      "Der Tag der Leistung kommt aus der Rechnung oder dem Beleg; fehlt er, zählt das Belegdatum. Übrige Unterschiede sind Buchungen ohne Rechnung oder Beleg, etwa Löhne und ihre Zahlung.",
    ],
  };
}
