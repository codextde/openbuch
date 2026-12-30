import { datumDeutsch, inBasisPoints, inCents, leistungsdatum, outgoingTaxIssues, PRICE_MODES, TAX_TREATMENTS, type TaxTreatment } from "@haben/core";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { land } from "../../../../lib/land.ts";
import { withActor } from "../../../db/actor.ts";
import type { Db, Tx } from "../../../db/index.ts";
import { stornoGrundFesthalten } from "../../buchhaltung/index.ts";
import { type Company, standardTexte } from "../../stammdaten/index.ts";
import { rechnungsangaben } from "../belegangaben.ts";
import { rechnungsangabenSchema } from "../belegangaben-schema.ts";
import { customerDraft } from "../customer-draft.ts";
import { assertCustomer, insertDraft } from "../invoice-drafts.ts";
import type { Invoice } from "../invoices.ts";
import { kleinunternehmerAmLeistungstag } from "../kleinunternehmer-leistung.ts";

/*
 * Rechnungskorrektur ohne Rechnung in den Büchern: Jahresbonus, Jahresrabatt oder eine Rechnung aus dem früheren Programm. Die
 * ursprünglichen Rechnungen bleiben, wie sie sind (Abschn. 17.1 Abs. 3a UStAE); der Beleg zeigt, wie sich die Minderung auf die
 * Steuersätze verteilt (§ 17 Abs. 4 UStG), und nennt die Rechnungen oder den Zeitraum (§ 31 Abs. 5 UStDV).
 *
 * Gebucht wird sie wie die Korrektur zu einer Rechnung vor dem Start (korrekturVorStart in invoice-tax.ts): Der Kunde hat ein Guthaben,
 * und die Umsatzsteuer sinkt erst, wenn es ausgezahlt oder verrechnet ist, bei Soll wie bei Ist (Abschn. 17.1 Abs. 2 Satz 3 UStAE).
 * Für eine noch offene Rechnung in OpenBuch ist die Korrektur an dieser Rechnung richtig.
 */

/** externalSource der freien Korrekturen; der führende Unterstrich ist in der REST-API unzulässig (external-reference.ts) */
const FREIE_KORREKTUR = "_openbuch-korrektur";

export const istFreieKorrektur = (r: Pick<Invoice, "kind" | "correctsId" | "externalSource">): boolean =>
  r.kind === "korrektur" && r.correctsId === null && r.externalSource === FREIE_KORREKTUR;

/** Steuerfälle, bei denen feststeht, wo und wann die Minderung zu melden ist. Alles andere geht nur an der Rechnung selbst. */
const STEUERFAELLE = [
  "regulaer",
  "kleinunternehmer",
  "bauleistung_13b",
  "reverse_charge",
  "ig_lieferung",
  "drittland",
] as const satisfies readonly TaxTreatment[];

const { concerns, reason, reasonPrinted } = rechnungsangabenSchema.shape;

export const freieKorrekturSchema = z
  .object({
    contactId: z.uuid("Wähle den Kunden."),
    issueDate: z.iso.date(),
    serviceFrom: z.iso.date().nullable(),
    serviceTo: z.iso.date().nullable(),
    taxTreatment: z.enum(STEUERFAELLE, "Bei diesem Steuerfall geht eine Korrektur nur an der Rechnung selbst."),
    priceMode: z.enum(PRICE_MODES),
    /** Beträge ohne Vorzeichen, je Steuersatz mindestens eine Zeile */
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1, "Bezeichnung fehlt").max(500),
          amount: inCents(z.int().min(1, "Betrag fehlt").max(1_000_000_000_00)),
          taxRate: inBasisPoints(z.union([z.literal(0), z.literal(700), z.literal(1900)])),
        }),
      )
      .min(1, "Trag ein, was du gutschreibst.")
      .max(50),
    concerns,
    reason,
    reasonPrinted,
  })
  .refine((d) => !d.serviceFrom || !d.serviceTo || d.serviceFrom <= d.serviceTo, { message: "Der Zeitraum endet vor seinem Beginn.", path: ["serviceTo"] });

export type FreieKorrekturInput = z.input<typeof freieKorrekturSchema>;

/** Legt den Entwurf an; danach ist er eine Korrektur wie jede andere, mit Beträgen unter 0 */
export async function freieKorrekturAnlegen(actor: string, input: FreieKorrekturInput): Promise<{ id: string }> {
  const { lines, taxTreatment, priceMode, issueDate, serviceFrom, serviceTo, contactId, ...extras } = freieKorrekturSchema.parse(input);
  return withActor(actor, async (tx) => {
    await assertCustomer(tx, contactId);
    const { draft } = await customerDraft(tx, contactId, issueDate);
    const { kopf: intro, fuss: note } = await standardTexte("korrektur", null, tx);
    const { showsVat } = TAX_TREATMENTS[taxTreatment];
    const invoice = await insertDraft(
      tx,
      {
        ...draft,
        serviceFrom,
        serviceTo,
        paymentTermDays: 0,
        skonto: [],
        intro,
        note,
        taxTreatment,
        exemptionReason: "",
        taxDetails: taxTreatment === draft.taxTreatment ? draft.taxDetails : null,
        priceMode: showsVat ? priceMode : "netto",
        lines: lines.map(({ description, amount, taxRate }) => ({
          description,
          quantity: 1000,
          unit: "Psch.",
          unitPrice: -amount,
          taxRate: showsVat ? taxRate : 0,
        })),
        extras: { ...extras, concerns: extras.concerns ?? null },
      },
      { kind: "korrektur", externalSource: FREIE_KORREKTUR, externalId: randomUUID() },
    );
    return { id: invoice.id };
  });
}

/** Was gegen das Festschreiben einer freien Korrektur spricht; an der Rechnung selbst folgt die Steuer dieser */
export async function freieKorrekturIssues(invoice: Invoice, company: Company, q: Db | Tx): Promise<string[]> {
  if (!istFreieKorrektur(invoice)) return [];
  const { issueDate, serviceFrom, serviceTo, taxTreatment, taxDetails } = invoice;
  const betrifft = (await rechnungsangaben(q, invoice.id)).concerns ?? [];
  const spaeter = betrifft.find((r) => r.issueDate > issueDate);
  const tag = leistungsdatum({
    belegdatum:
      betrifft
        .map((r) => r.issueDate)
        .sort()
        .at(-1) ?? issueDate,
    leistungVon: serviceFrom,
    leistungBis: serviceTo,
  });
  const amLeistungstag = await kleinunternehmerAmLeistungstag(company, taxTreatment, tag, q);
  return [
    ...outgoingTaxIssues(taxTreatment, taxDetails, company.kleinunternehmer, land.inland, amLeistungstag),
    ...(betrifft.length === 0 && !serviceFrom && !serviceTo ? ["Nenne die betroffenen Rechnungen oder den Zeitraum"] : []),
    ...(spaeter ? [`Die Rechnung ${spaeter.number} vom ${datumDeutsch(spaeter.issueDate)} ist jünger als die Korrektur`] : []),
  ];
}

/** Grund einer Korrektur beim Festschreiben ins Protokoll; beim Storno hält ihn cancelInvoice fest */
export async function korrekturGrundFesthalten(tx: Tx, { id, kind }: Pick<Invoice, "id" | "kind">): Promise<void> {
  if (kind === "korrektur") await stornoGrundFesthalten(tx, "rechnung", id, (await rechnungsangaben(tx, id)).reason ?? "");
}
