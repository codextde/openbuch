import {
  type Cents,
  EU_SCHWELLE,
  euEinordnung,
  type EuKunde,
  euLand,
  type EuRechnung,
  euSchwelle,
  type EuSchwellenStand,
  euSchwelleUeberschritten,
  formatEuro,
  kalenderjahr,
  kalenderjahrZeitraum,
  kleinunternehmerRegelnGelten,
  leistungsdatum,
  istOss,
  OSS_BEHANDLUNG_KEYS,
  type TaxTreatment,
  kaeuferAnzeige,
} from "@haben/core";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { EuSchwelleBestaetigung } from "../../../lib/festschreib-bestaetigung.ts";
import { formatDate } from "../../../lib/format.ts";
import { land } from "../../../lib/land.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { InvoiceError } from "./invoice-error.ts";
import type { Invoice } from "./invoices.ts";
import { kleinunternehmerAmLeistungstag } from "./kleinunternehmer-leistung.ts";
import { alsEuRechnung, euVerkaeufeOhneRechnung } from "./openbuch/eu-verkaeufe.ts";
import { ossEinnahmenOhneRechnung } from "./oss-einnahmen.ts";

/*
 * Umsätze an Privatkunden im EU-Ausland (#3656): der Stand zur Schwelle von 10.000 € aus den festgeschriebenen Rechnungen,
 * die Verkäufe ohne Rechnung (mit deutscher Steuer, sobald ihr Land bekannt ist: openbuch/eu-verkaeufe.ts) und die Rückfrage vor der Rechnung, die sie überschreitet. Regeln und Quellen: packages/core/src/eu-schwelle.ts.
 */

/** Behandlungen, die hier zählen können. § 19 UStG steht für Jahre vor einem Wechsel zur Regelbesteuerung dabei: ungeklärt */
const BEHANDLUNGEN = ["regulaer", "eu_sonstige", "steuerfrei", "kleinunternehmer", ...OSS_BEHANDLUNG_KEYS] as const;

/** Folgt tax-details.ts (§ 19 UStG), copyInvoice (Abschlags- und Schlussrechnungen) und replacementProblem (Korrektur) */
function ohneErsatz(rechnung: Pick<Invoice, "taxTreatment" | "variant"> & { korrigiert: boolean }): EuRechnung["ohneErsatz"] {
  if (rechnung.taxTreatment === "kleinunternehmer") return "kleinunternehmer";
  if (rechnung.variant !== null) return "abschlag";
  return rechnung.korrigiert ? "korrektur" : null;
}

/** Stand mit den Rechnungen und Verkäufen ohne Rechnung, aus denen er entsteht, neueste zuerst */
export type EuSchwellenStandMitRechnungen = EuSchwellenStand & { rechnungen: EuRechnung[] };

/**
 * Stand im Kalenderjahr `jahr` mit dem Vorjahr. Storno und Korrekturen mindern ihre Rechnung und damit das Jahr der
 * ursprünglichen Leistung; Haben sieht nur Rechnungen und Verkäufe, die in Haben stehen.
 */
export async function euSchwellenStand(jahr: number, q: Db | Tx = db): Promise<EuSchwellenStandMitRechnungen> {
  const { von } = kalenderjahrZeitraum(jahr - 1);
  const { bis } = kalenderjahrZeitraum(jahr);
  const einnahmen = (await ossEinnahmenOhneRechnung(q))
    .filter((e) => e.behandlung !== "oss_dienst" && e.tag >= von && e.tag <= bis)
    .map(
      ({ quelle, id, transactionId, datum, kunde, land: zielland, tag: leistungstag, netto }): EuRechnung => ({
        quelle,
        id: transactionId ?? id,
        nummer: formatDate(datum),
        kunde,
        land: zielland,
        leistungstag,
        netto,
        einordnung: "schwelle",
        ohneErsatz: null,
        imZielland: true,
      }),
    );
  const mitDeutscherSteuer = (await euVerkaeufeOhneRechnung({ von, bis, mitLand: true }, q)).flatMap(alsEuRechnung);
  const rechnungen = [...(await euRechnungen(von, bis, q)), ...einnahmen, ...mitDeutscherSteuer]
    .filter((r) => r.einordnung !== "zaehlt_nicht")
    .toSorted((a, b) => b.leistungstag.localeCompare(a.leistungstag) || b.nummer.localeCompare(a.nummer, "de", { numeric: true }));
  return { ...euSchwelle(rechnungen, jahr), rechnungen };
}

/** Festgeschriebene Rechnungen an Kunden im EU-Ausland mit Leistung in diesem Zeitraum, netto nach Storno und Korrekturen */
export async function euRechnungen(von: string, bis: string, q: Db | Tx = db): Promise<(EuRechnung & { taxTreatment: TaxTreatment })[]> {
  const i = schema.invoices;
  const leistungstag = sql<string>`coalesce(${i.serviceDate}, ${i.serviceTo}, ${i.serviceFrom}, ${i.issueDate})`;
  // Das Storno einer Korrektur verweist auf die Korrektur: Es hebt ihre Minderung wieder auf
  const gemindert = sql<number>`(
    select coalesce(sum(k.net + coalesce((select sum(s.net) from ${i} s where s.corrects_id = k.id and s.status = 'final'), 0)), 0)
    from ${i} k where k.corrects_id = ${i}.id and k.status = 'final')`;
  const zeilen = await q
    .select({
      id: i.id,
      nummer: i.number,
      buyer: i.buyer,
      taxTreatment: i.taxTreatment,
      taxDetails: i.taxDetails,
      leistungstag: sql<string>`${leistungstag}::text`,
      netto: sql<number>`(${i.net} + ${gemindert})::bigint`.mapWith(Number),
      variant: i.variant,
      korrigiert: sql<boolean>`exists (select 1 from ${i} k where k.corrects_id = ${i}.id and k.kind = 'korrektur' and k.status = 'final')`,
    })
    .from(i)
    .where(
      and(
        eq(i.status, "final"),
        eq(i.kind, "rechnung"),
        // Eine Gutschrift stellt nur ein Unternehmen oder eine juristische Person aus (§ 14 Abs. 2 Satz 5 UStG)
        isNull(i.documentType),
        inArray(i.taxTreatment, [...BEHANDLUNGEN]),
        gte(leistungstag, von),
        lte(leistungstag, bis),
        // Das Inland gleich in der Datenbank weglassen; ob das Land zählt, entscheidet euLand
        or(sql`${i.buyer} ->> 'land' <> ${land.inland}`, inArray(i.taxTreatment, ["eu_sonstige", ...OSS_BEHANDLUNG_KEYS])),
      ),
    );
  return zeilen.flatMap((z) => {
    const zielland = euLand(z.taxTreatment, z.taxDetails, z.buyer, land.inland);
    if (!zielland || z.netto === 0) return [];
    return [
      {
        id: z.id,
        nummer: z.nummer ?? "",
        kunde: kaeuferAnzeige(z.buyer),
        land: zielland,
        leistungstag: z.leistungstag,
        netto: z.netto,
        einordnung: euEinordnung(z.taxTreatment, z.taxDetails, z.leistungstag),
        ohneErsatz: ohneErsatz(z),
        imZielland: istOss(z.taxTreatment) || z.taxTreatment === "eu_sonstige",
        taxTreatment: z.taxTreatment,
      },
    ];
  });
}

/** Stand des laufenden Jahres für die Übersicht, ohne die einzelnen Rechnungen */
export async function euSchwelleLaufendesJahr(heute: string): Promise<{ stand: EuSchwellenStand; heute: string }> {
  const { rechnungen: _rechnungen, ...stand } = await euSchwellenStand(kalenderjahr(heute));
  return { stand, heute };
}

export class EuSchwelleError extends InvoiceError {
  constructor(
    readonly jahr: number,
    readonly vorjahr: Cents,
    readonly laufend: Cents,
    readonly rechnung: Cents,
  ) {
    super(
      vorjahr > EU_SCHWELLE
        ? `Deine Umsätze an Privatkunden in anderen EU-Ländern lagen ${jahr - 1} über ${formatEuro(EU_SCHWELLE)}. Darüber gilt die Umsatzsteuer im Land des Kunden: Trag den Wechsel unter Umsatzsteuer › One-Stop-Shop ein und wähle in der Rechnung die Steuer des Ziellands.`
        : `Mit dieser Rechnung liegen deine Umsätze an Privatkunden in anderen EU-Ländern ${jahr} über ${formatEuro(EU_SCHWELLE)}. Darüber gilt die Umsatzsteuer im Land des Kunden: Trag den Wechsel unter Umsatzsteuer › One-Stop-Shop ein und wähle in der Rechnung die Steuer des Ziellands.`,
    );
    this.name = "EuSchwelleError";
  }
}

/**
 * Rückfrage vor der Rechnung, mit der die Schwelle überschritten wird, und danach vor jeder weiteren: Ihr Leistungsort liegt
 * im Land des Kunden (Abschn. 3a.9a Abs. 1 Satz 1 Nr. 1 Satz 3 UStAE). Ist bei „EU: Dienstleistung ohne Reverse Charge“ der
 * Ort schon im Ausland bestätigt, fragt Haben nach der Überschreitung nicht mehr. Bestätigt gilt nur für dieselben Beträge.
 */
export async function pruefeEuSchwelle(
  tx: Tx,
  invoice: Pick<Invoice, "kind" | "taxTreatment" | "taxDetails" | "issueDate" | "serviceFrom" | "serviceTo" | "serviceDate">,
  kunde: EuKunde,
  rechnung: Cents,
  firma: { kleinunternehmer: boolean },
  bestaetigt?: EuSchwelleBestaetigung,
): Promise<void> {
  if (invoice.kind !== "rechnung" || rechnung <= 0) return;
  // Weist schon die Steuer des Ziellands aus
  if (istOss(invoice.taxTreatment)) return;
  // Der Leistungstag, den das Festschreiben einfriert; beim Rechnungsaustausch der des Vorgängers
  const tag = invoice.serviceDate ?? leistungsdatum({ belegdatum: invoice.issueDate, leistungVon: invoice.serviceFrom, leistungBis: invoice.serviceTo });
  if (!euLand(invoice.taxTreatment, invoice.taxDetails, kunde, land.inland)) return;
  if (euEinordnung(invoice.taxTreatment, invoice.taxDetails, tag) !== "schwelle") return;
  // § 19 UStG zählt am Leistungstag, wie bei der Frage im Editor (euFrage)
  if (kleinunternehmerRegelnGelten(firma.kleinunternehmer, await kleinunternehmerAmLeistungstag(firma, invoice.taxTreatment, tag, tx))) return;

  const jahr = kalenderjahr(tag);
  const stand = await euSchwellenStand(jahr, tx);
  const { vorjahr, laufend } = { vorjahr: stand.vorjahr.schwelle, laufend: stand.laufend.schwelle };
  if (!euSchwelleUeberschritten({ vorjahr, laufend }, rechnung)) return;
  const schonDarueber = euSchwelleUeberschritten({ vorjahr, laufend }, 0);
  if (schonDarueber && invoice.taxTreatment === "eu_sonstige") return;
  if (bestaetigt?.vorjahr === vorjahr && bestaetigt.laufend === laufend && bestaetigt.rechnung === rechnung) return;
  throw new EuSchwelleError(jahr, vorjahr, laufend, rechnung);
}
