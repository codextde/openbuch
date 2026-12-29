import {
  type BasisPoints,
  type Bericht,
  berichtCsv,
  BWA_TITEL,
  type BwaForm,
  bwaAnteilText,
  bwaKumuliertText,
  bwaZeitraumText,
  type Cents,
  ergebnisOhneUst,
  FORM01,
  FORM43,
  type Form43Werte,
  form43,
  gewinnermittlungImZeitraum,
  istPlanbar,
  kumuliert,
  monatsendeVon,
  planForm01,
  planForm43,
  planMonate,
  roundHalfAwayFromZero,
  type WirtschaftsjahrEinstellung,
  type Zeitraum,
  zeitraumImDateinamen,
  jahreVon,
} from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { ansichtenFuer, BWA_ANSICHT_NAME, type BwaAnsicht, type BwaAnsichtWahl } from "../../../lib/bwa-ansichten.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { anlagenFuerBwa } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { anteile } from "./bwa.ts";
import { form01Werte } from "./bwa-form01.ts";
import { leistungUndZahlung } from "./bwa-leistung.ts";
import { planLaden } from "./plan-speicher.ts";

/*
 * Weitere Ansichten der BWA: Anteile an Erlösen und Kosten (AU-029, AU-035), Jahresübersicht (AU-030), Rückschau (AU-032), Plan und Ist
 * (AU-033) und die Überleitung von der Leistung zur Zahlung (AU-036 bis AU-040, bwa-leistung.ts). Alle rechnen mit denselben Beträgen wie
 * die BWA und liefern dieselbe Form: Spalten und Zeilen, für Seite, CSV und PDF.
 */

export interface BwaAnsichtSpalte {
  titel: string;
  art: "betrag" | "prozent";
  /** Zeitraum der Beträge; die Seite öffnet damit die BWA */
  zeitraum: Zeitraum | null;
}

export interface BwaAnsichtZeile {
  key: string;
  label: string;
  art: "zeile" | "summe" | "ergebnis";
  /** Cent oder Basispunkte, je nach Art der Spalte */
  werte: (number | null)[];
}

export interface BwaAnsichtBericht {
  ansicht: BwaAnsicht;
  form: BwaForm;
  /** Ohne Bericht steht hier, warum */
  hindernis: "wechsel" | "ohnePlan" | null;
  spalten: BwaAnsichtSpalte[];
  zeilen: BwaAnsichtZeile[];
  /** Nur bei „Leistung und Zahlung“: fällige und noch nicht fällige Umsatzsteuer der Verkäufe */
  ust: BwaAnsichtZeile[];
  hinweise: string[];
}

type Werte = Readonly<Record<string, Cents>>;

const definitionen = (form: BwaForm): readonly { key: string; label: string; art: BwaAnsichtZeile["art"] }[] => (form === "form01" ? FORM01 : FORM43);

/** Basispunkte; ohne Wert bei einer Bezugsgröße bis 0, wie die Anteile der BWA */
const quote = (zaehler: Cents, nenner: Cents): BasisPoints | null => (nenner > 0 ? roundHalfAwayFromZero((zaehler * 10_000) / nenner) : null);

/** Die Werte der Form je Zeitraum, das Journal einmal für alle */
async function werteJe(zeitraeume: readonly Zeitraum[], form: BwaForm, einstellung: WirtschaftsjahrEinstellung, q: Db | Tx): Promise<Werte[]> {
  const jahre = [...new Set(zeitraeume.flatMap((z) => jahreVon(z, einstellung)))].sort();
  const anlagen = await anlagenFuerBwa(jahre, q);
  if (form === "form01") return (await form01Werte(zeitraeume, q, anlagen)).map((w) => w!);
  const alle = await anteile(zeitraeume, q, anlagen);
  return zeitraeume.map((z) => form43(alle, z));
}

const BASIS = { form43: ["summeErloese", "summeKosten"], form01: ["gesamtleistung", "gesamtkosten"] } as const;

/** Zeitraum und kumuliert, jeweils mit dem Anteil an Erlösen bzw. Leistung und an den Kosten */
async function mitAnteilen(zeitraum: Zeitraum, form: BwaForm, einstellung: WirtschaftsjahrEinstellung, q: Db | Tx) {
  const kum = kumuliert(zeitraum, einstellung);
  const werte = await werteJe([zeitraum, kum], form, einstellung, q);
  const [erloese, kosten] = BASIS[form];
  const anteil = form === "form43" ? "% Erlöse" : "% Leistung";
  const spalten = [
    [zeitraum, bwaZeitraumText(zeitraum, true)],
    [kum, bwaKumuliertText(kum)],
  ] as const;
  return {
    spalten: spalten.flatMap(([z, titel]): BwaAnsichtSpalte[] => [
      { titel, art: "betrag", zeitraum: z },
      { titel: anteil, art: "prozent", zeitraum: null },
      { titel: "% Kosten", art: "prozent", zeitraum: null },
    ]),
    zeilen: definitionen(form).map(({ key, label, art }) => ({
      key,
      label,
      art,
      werte: werte.flatMap((w) => [w[key]!, quote(w[key]!, w[erloese]!), quote(w[key]!, w[kosten]!)]),
    })),
    hinweise: [
      form === "form43"
        ? "Anteile an der Summe der Erlöse und an der Summe der Kosten, beide ohne Umsatzsteuer. Ist eine Bezugsgröße 0 oder negativ, fehlt der Anteil."
        : "Anteile an der Gesamtleistung und an den Gesamtkosten. Ist eine Bezugsgröße 0 oder negativ, fehlt der Anteil.",
    ],
  };
}

const monate = (z: Zeitraum): Zeitraum[] => planMonate(z).map((erster, i) => ({ von: i === 0 ? z.von : erster, bis: monatsendeVon(erster) }));

/** Je drei Monate ab dem ersten; das letzte Quartal kann im Rumpfjahr kürzer sein */
const quartale = (z: Zeitraum): Zeitraum[] => monate(z).flatMap((m, i, alle) => (i % 3 === 0 ? [{ von: m.von, bis: (alle[i + 2] ?? alle.at(-1)!).bis }] : []));

/** Zwölf Monate bzw. vier Quartale bis zum Ende des Zeitraums */
function zurueck({ bis }: Zeitraum): Zeitraum {
  const [jahr, monat] = bis.split("-").map(Number) as [number, number];
  const von = monat === 12 ? `${jahr}-01-01` : `${jahr - 1}-${String(monat + 1).padStart(2, "0")}-01`;
  return { von, bis };
}

/** Monate oder Quartale nebeneinander mit ihrer Summe */
async function nebeneinander(gesamt: Zeitraum, raster: "monat" | "quartal", form: BwaForm, einstellung: WirtschaftsjahrEinstellung, q: Db | Tx) {
  const spalten = raster === "quartal" ? quartale(gesamt) : monate(gesamt);
  const einJahr = gesamt.von.slice(0, 4) === gesamt.bis.slice(0, 4);
  const ohneJahr = (titel: string) => titel.replace(/ \d{4}$/, "");
  const werte = await werteJe([...spalten, gesamt], form, einstellung, q);
  return {
    spalten: [
      // Liegen alle Spalten in einem Kalenderjahr, steht es schon in der Überschrift
      ...spalten.map((z): BwaAnsichtSpalte => ({ titel: einJahr ? ohneJahr(bwaZeitraumText(z, true)) : bwaZeitraumText(z, true), art: "betrag", zeitraum: z })),
      { titel: "Summe", art: "betrag", zeitraum: gesamt } satisfies BwaAnsichtSpalte,
    ],
    zeilen: definitionen(form).map(({ key, label, art }) => ({ key, label, art, werte: werte.map((w) => w[key]!) })),
    hinweise: [],
  };
}

const mitErgebnisOhneUst = (w: Werte): Werte => ({ ...w, ergebnis: ergebnisOhneUst(w as Form43Werte) });

/** Ist, Plan, Differenz und Erfüllung für den Zeitraum und kumuliert; ohne Plan für das Jahr null */
async function planUndIst(zeitraum: Zeitraum, jahr: number, form: BwaForm, einstellung: WirtschaftsjahrEinstellung, q: Db | Tx) {
  const plan = await planLaden(jahr, q);
  if (!plan) return null;
  const kum = kumuliert(zeitraum, einstellung);
  const zeitraeume = [zeitraum, kum];
  const roh = await werteJe(zeitraeume, form, einstellung, q);
  const ist = form === "form43" ? roh.map(mitErgebnisOhneUst) : roh;
  const soll = zeitraeume.map((z) => (form === "form43" ? mitErgebnisOhneUst(planForm43(plan.werte, z)) : (planForm01(plan.werte, z) as Werte)));
  const zeilen = definitionen(form).flatMap(({ key, label, art }): BwaAnsichtZeile[] => {
    const ohneUst = form === "form43" && key === "ergebnis";
    if (!ohneUst && !istPlanbar(form, key)) return [];
    const werte = ist.flatMap((w, i) => {
      const geplant = soll[i]![key]!;
      return [w[key]!, geplant, w[key]! - geplant, quote(w[key]!, geplant)];
    });
    return [{ key, label: ohneUst ? "Ergebnis ohne Umsatzsteuer" : label, art, werte }];
  });
  const spalten = [
    [zeitraum, bwaZeitraumText(zeitraum, true)],
    [kum, bwaKumuliertText(kum)],
  ] as const;
  return {
    spalten: spalten.flatMap(([z, titel]): BwaAnsichtSpalte[] => [
      { titel: `Ist ${titel}`, art: "betrag", zeitraum: z },
      { titel: "Plan", art: "betrag", zeitraum: null },
      { titel: "Differenz", art: "betrag", zeitraum: null },
      { titel: "Erfüllung", art: "prozent", zeitraum: null },
    ]),
    zeilen,
    hinweise: [
      "Erfüllung ist Ist geteilt durch Plan; ohne Planbetrag fehlt sie. Bei Kosten heißt über 100 %: mehr ausgegeben als geplant.",
      ...(form === "form43" ? ["Umsatzsteuer, Vorsteuer und Buchwerte verkaufter Anlagen sind nicht geplant und fehlen hier."] : []),
      ...(plan.zeitraumGeaendert ? ["Das Wirtschaftsjahr hat seit dem Speichern des Plans andere Monate."] : []),
    ],
  };
}

export async function bwaAnsicht({ ansicht: gewuenscht, jahr, zeitraum, raster }: BwaAnsichtWahl, q: Db | Tx = db): Promise<BwaAnsichtBericht> {
  const company = await loadCompany(q);
  const einstellung = wirtschaftsjahrEinstellung(company);
  const kum = kumuliert(zeitraum, einstellung);
  const gesamt = gewuenscht === "rueckschau" ? zurueck(zeitraum) : kum;
  const art = gewinnermittlungImZeitraum(company, gesamt.von, gesamt.bis);
  const form: BwaForm = (art ?? gewinnermittlungImZeitraum(company, zeitraum.von, zeitraum.bis)) === "bilanz" ? "form01" : "form43";
  const ansicht = ansichtenFuer(form).includes(gewuenscht) ? gewuenscht : "jahr";
  const ohne = (hindernis: NonNullable<BwaAnsichtBericht["hindernis"]>): BwaAnsichtBericht => ({
    ansicht,
    form,
    hindernis,
    spalten: [],
    zeilen: [],
    ust: [],
    hinweise: [],
  });
  if (!art) return ohne("wechsel");
  const teile =
    ansicht === "anteile"
      ? await mitAnteilen(zeitraum, form, einstellung, q)
      : ansicht === "plan"
        ? await planUndIst(zeitraum, jahr, form, einstellung, q)
        : ansicht === "leistung"
          ? await leistungUndZahlung([zeitraum, kum], einstellung, q)
          : await nebeneinander(gesamt, raster, form, einstellung, q);
  return teile ? { ansicht, form, hindernis: null, ust: [], ...teile } : ohne("ohnePlan");
}

/** Zeilen ohne Betrag fehlen, solange die Seite sie nicht ausdrücklich zeigt; Summen und Ergebnisse stehen immer */
export const sichtbareAnsichtZeilen = (zeilen: readonly BwaAnsichtZeile[], leer: boolean): BwaAnsichtZeile[] =>
  zeilen.filter((z) => leer || z.art !== "zeile" || z.werte.some((wert) => wert !== null && wert !== 0));

/** Die gezeigte Ansicht als Datei; null, wenn es sie nicht gibt */
export async function bwaAnsichtDatei(wahl: BwaAnsichtWahl, leer: boolean, format: "csv" | "pdf", heute: string) {
  const b = await bwaAnsicht(wahl);
  if (b.hindernis) return null;
  const { name: firma } = await loadCompany();
  const schmal = b.spalten.length > 8;
  const zellen = (z: BwaAnsichtZeile) => ({
    zellen: [z.label, ...z.werte.map((wert, i) => (wert === null ? null : b.spalten[i]!.art === "prozent" ? bwaAnteilText(wert) : wert))],
    ...(z.art === "zeile" ? {} : { art: "summe" as const }),
  });
  const spalten = [
    { titel: "Position" },
    ...b.spalten.map(({ titel, art }) => ({
      titel,
      rechts: true,
      breite: art === "prozent" ? ("6em" as const) : schmal ? ("7em" as const) : ("10em" as const),
    })),
  ];
  const bericht: Bericht = {
    titel: `${BWA_TITEL[b.form]}: ${BWA_ANSICHT_NAME[b.ansicht]}`,
    firma,
    quer: true,
    kopf: [
      ["Zeitraum", bwaZeitraumText(wahl.zeitraum)],
      ["Stand", formatDate(heute)],
    ],
    tabellen: [
      { spalten, zeilen: sichtbareAnsichtZeilen(b.zeilen, leer).map(zellen) },
      ...(b.ust.length > 0 ? [{ titel: "Umsatzsteuer aus Verkäufen", spalten, zeilen: b.ust.map(zellen) }] : []),
    ],
    hinweise: ["Beträge in Euro.", ...b.hinweise],
  };
  const filename = companyFilename(`BWA-${BWA_ANSICHT_NAME[b.ansicht].replaceAll(" ", "-")}-${zeitraumImDateinamen(wahl.zeitraum)}`, firma, format);
  return format === "csv" ? { format, csv: berichtCsv(bericht), filename } : { format, pdf: buildBerichtPdf(bericht, heute), filename };
}
