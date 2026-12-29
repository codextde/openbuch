import {
  type BwaForm,
  type Cents,
  form01Betrag,
  type Form01Zeile,
  form01Zeile,
  imZeitraum,
  istSteuerkonto,
  type Kontenrahmen,
  resolveOwnAccount,
  wirtschaftsjahrZu,
  type Zeitraum,
} from "@haben/core";
import { and, eq, inArray, ne, not, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { EntwicklungAnsicht } from "../../../lib/geschaeftsentwicklung.ts";
import { db, schema } from "../../db/index.ts";
import { anlagenFuerBwa } from "../buchhaltung/index.ts";
import { loadOwnAccountParents } from "../eigene-konten/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { anlagenSalden, regelmaessigeAfa } from "./bwa-form01.ts";
import { bwaJahresmonate, bwaMonate, monateBis } from "./bwa-monate.ts";
import { euerForYear } from "./reports.ts";

export interface Geschaeftsentwicklung {
  jahr: number;
  form: BwaForm;
  /** Erster Monat des Wirtschaftsjahres, 1–12 */
  beginnMonat: number;
  ansicht: EntwicklungAnsicht;
  /** Je Kalendermonat, Januar zuerst */
  einnahmen: Cents[];
  ausgaben: Cents[];
  /** Letzter Tag, der zählt: heute, im vergangenen Jahr dessen Ende */
  bis: string;
}

const ERTRAG: ReadonlySet<Form01Zeile> = new Set([
  "umsatzerloese",
  "bestandsveraenderungen",
  "eigenleistungen",
  "sonstigeErloese",
  "zinsertrag",
  "neutralErtrag",
  "kalkulatorisch",
]);

const leer = () => Array.from({ length: 12 }, () => 0);
const monatsIndex = (datum: string) => Number(datum.slice(5, 7)) - 1;

/**
 * Erträge und Aufwand aus dem Journal nach dem Datum des Belegs oder der Leistung. Eine Gegenbuchung zählt am Tag der aufgehobenen Buchung,
 * wenn sie dort steht, sonst an ihrem eigenen. Brutto kommt die Umsatzsteuer der Buchung dazu; bei § 13b hebt sie sich auf.
 */
async function ausJournal(zeitraum: Zeitraum, jahr: number, nach: "beleg" | "leistung", brutto: boolean) {
  const { journalEntries: e, journalLines: l, invoices: i, documents: d } = schema;
  const o = alias(e, "ursprung");
  const beleg = sql`coalesce(${i.issueDate}, ${d.documentDate})`;
  const leistung = sql`coalesce(${i.serviceDate}, ${i.serviceTo}, ${i.serviceFrom}, ${d.serviceTo}, ${d.serviceFrom})`;
  const quelle = nach === "beleg" ? sql`coalesce(${beleg}, ${e.date})` : sql`coalesce(${leistung}, ${beleg}, ${e.date})`;
  const tag = sql<string>`(case when ${e.reversesId} is null or ${o.date} = ${e.date} then ${quelle} else ${e.date} end)`;
  const zeilen = await db
    .select({
      buchung: e.id,
      tag: sql<string>`${tag}::text`,
      kontenrahmen: e.kontenrahmen,
      konto: l.account,
      saldo: sql<string>`sum(${l.debit} - ${l.credit})`,
    })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .leftJoin(o, eq(o.id, e.reversesId))
    .leftJoin(i, and(eq(e.sourceType, "invoice"), eq(i.id, e.sourceId)))
    .leftJoin(d, and(inArray(e.sourceType, ["document", "freigabe"]), eq(d.id, e.sourceId)))
    .where(and(sql`${tag} between ${zeitraum.von} and ${zeitraum.bis}`, ne(e.sourceType, "eroeffnung"), not(regelmaessigeAfa())))
    .groupBy(e.id, tag, e.kontenrahmen, l.account);
  const eigene = { SKR03: await loadOwnAccountParents("SKR03", db), SKR04: await loadOwnAccountParents("SKR04", db) };

  const einnahmen = leer();
  const ausgaben = leer();
  const buche = (datum: string, zeile: Form01Zeile, saldo: Cents) => {
    const betrag = form01Betrag(zeile, saldo);
    if (ERTRAG.has(zeile)) einnahmen[monatsIndex(datum)]! += betrag;
    else ausgaben[monatsIndex(datum)]! += betrag;
  };
  const steuer = new Map<string, { tag: string; saldo: Cents; ertrag: boolean; aufwand: boolean }>();
  for (const z of zeilen) {
    const kontenrahmen = z.kontenrahmen as Kontenrahmen;
    const saldo = Number(z.saldo);
    const zeile = form01Zeile(kontenrahmen, resolveOwnAccount(kontenrahmen, z.konto, eigene[kontenrahmen]));
    if (zeile) buche(z.tag, zeile, saldo);
    if (!brutto) continue;
    const s = steuer.get(z.buchung) ?? { tag: z.tag, saldo: 0, ertrag: false, aufwand: false };
    if (zeile) s[ERTRAG.has(zeile) ? "ertrag" : "aufwand"] = true;
    else if (istSteuerkonto(kontenrahmen, z.konto)) s.saldo += saldo;
    steuer.set(z.buchung, s);
  }
  for (const s of steuer.values()) {
    if (!s.ertrag && !s.aufwand) continue;
    const zuErtrag = s.ertrag && s.aufwand ? s.saldo < 0 : s.ertrag;
    if (zuErtrag) einnahmen[monatsIndex(s.tag)]! -= s.saldo;
    else ausgaben[monatsIndex(s.tag)]! += s.saldo;
  }
  for (const a of await anlagenSalden(await anlagenFuerBwa([jahr], db), db)) {
    const zeile = form01Zeile(a.kontenrahmen, a.account);
    if (zeile && imZeitraum(zeitraum, a.datum)) buche(a.datum, zeile, a.saldo);
  }
  return { einnahmen, ausgaben };
}

/** Einnahmen und Ausgaben je Monat für die Übersicht, bis heute; `versatz` 0 = laufendes Wirtschaftsjahr, 1 = das davor */
export async function geschaeftsentwicklung(ansicht: EntwicklungAnsicht, versatz: 0 | 1, heute: string): Promise<Geschaeftsentwicklung> {
  const company = await loadCompany();
  const einstellung = wirtschaftsjahrEinstellung(company);
  const jahr = wirtschaftsjahrZu(heute, einstellung).jahr - versatz;
  const im = await bwaJahresmonate(jahr);
  const bis = im.zeitraum.bis < heute ? im.zeitraum.bis : heute;
  const gemeinsam = { jahr, form: im.form, beginnMonat: einstellung.beginnMonat, ansicht, bis };
  const gezaehlt = im.monate.slice(0, monateBis(im, heute));
  const nurGezaehlt = (werte: Cents[]) => werte.map((wert, i) => (gezaehlt.some((m) => monatsIndex(m.von) === i) ? wert : 0));

  if (ansicht === "zahlung-netto") {
    const { monthly } = await euerForYear(jahr);
    return { ...gemeinsam, einnahmen: nurGezaehlt(monthly.einnahmen), ausgaben: nurGezaehlt(monthly.ausgaben) };
  }
  if (ansicht !== "bwa") {
    const [nach, steuer] = ansicht.split("-") as ["beleg" | "leistung", "netto" | "brutto"];
    const { einnahmen, ausgaben } = await ausJournal(im.zeitraum, jahr, nach, steuer === "brutto");
    return { ...gemeinsam, einnahmen: nurGezaehlt(einnahmen), ausgaben: nurGezaehlt(ausgaben) };
  }
  const { werte } = await bwaMonate(jahr);
  const einnahmen = leer();
  const ausgaben = leer();
  for (const [i, monat] of gezaehlt.entries()) {
    const w = werte[i]!;
    const ein = im.form === "form43" ? w.summeEinnahmen! : w.gesamtleistung! + w.sonstigeErloese! + w.neutralerErtrag!;
    einnahmen[monatsIndex(monat.von)]! += ein;
    ausgaben[monatsIndex(monat.von)]! += ein - (im.form === "form43" ? w.ergebnis! : w.vorlaeufigesErgebnis!);
  }
  return { ...gemeinsam, einnahmen, ausgaben };
}
