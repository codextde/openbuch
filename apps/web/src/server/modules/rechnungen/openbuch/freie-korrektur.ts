import { datumDeutsch, inBasisPoints, inCents, leistungsdatum, outgoingTaxIssues, PRICE_MODES, TAX_TREATMENTS, umsatzSatzProblem } from "@haben/core";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { land } from "../../../../lib/land.ts";
import { KORREKTUR_STEUERFAELLE } from "../../../../openbuch/rechnungen/korrektur-steuerfaelle.ts";
import { withActor } from "../../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../../db/index.ts";
import { stornoGrundFesthalten, stornoGruende } from "../../buchhaltung/index.ts";
import { type Company, standardTexte } from "../../stammdaten/index.ts";
import { rechnungsangaben } from "../belegangaben.ts";
import { rechnungsangabenSchema } from "../belegangaben-schema.ts";
import { customerDraft } from "../customer-draft.ts";
import { assertCustomer } from "../draft-kunde.ts";
import { insertDraft } from "../invoice-drafts.ts";
import { InvoiceError } from "../invoice-error.ts";
import type { Invoice } from "../invoices.ts";
import { kleinunternehmerAmLeistungstag } from "../kleinunternehmer-leistung.ts";
import { archivangabe } from "./belegarchiv.ts";

/*
 * Rechnungskorrektur ohne Rechnung in den Büchern: Jahresbonus, Jahresrabatt oder eine Rechnung aus dem früheren Programm. Die
 * ursprünglichen Rechnungen bleiben, wie sie sind (Abschn. 17.1 Abs. 3a UStAE); der Beleg zeigt, wie sich die Minderung auf die
 * Steuersätze verteilt (§ 17 Abs. 4 UStG), und nennt die Rechnungen oder den Zeitraum (§ 31 Abs. 5 UStDV).
 *
 * Gebucht wird sie wie die Korrektur zu einer Rechnung vor dem Start (korrekturVorStart in invoice-tax.ts): Der Kunde hat ein Guthaben,
 * und die Umsatzsteuer sinkt erst, wenn es ausgezahlt oder verrechnet ist, bei Soll wie bei Ist (Abschn. 17.1 Abs. 2 Satz 3 UStAE).
 * Eine Rechnung aus OpenBuch korrigierst du an ihr selbst: Nur dort sind Steuersatz und Höchstbetrag bekannt (eigeneRechnungen).
 */

/** externalSource der freien Korrekturen; der führende Unterstrich ist in der REST-API unzulässig (external-reference.ts) */
const FREIE_KORREKTUR = "_openbuch-korrektur";

export const istFreieKorrektur = (r: Pick<Invoice, "kind" | "correctsId" | "externalSource">): boolean =>
  r.kind === "korrektur" && r.correctsId === null && r.externalSource === FREIE_KORREKTUR;

/** Was die Rechnungsseite zusätzlich zeigt; `korrekturen`: Stornos und Korrekturen zur Rechnung */
export const rechnungsmerkmale = async (invoice: Invoice, korrekturen: readonly { id: string }[]) => ({
  extras: await rechnungsangaben(db, invoice.id),
  stornoGruende: await stornoGruende([invoice.id, ...korrekturen.map(({ id }) => id)]),
  freieKorrektur: istFreieKorrektur(invoice),
  archiv: await archivangabe("rechnung", invoice.id),
});

const { concerns, reason, reasonPrinted } = rechnungsangabenSchema.shape;

export const freieKorrekturSchema = z
  .object({
    contactId: z.uuid("Wähle den Kunden."),
    issueDate: z.iso.date(),
    serviceFrom: z.iso.date().nullable(),
    serviceTo: z.iso.date().nullable(),
    taxTreatment: z.enum(KORREKTUR_STEUERFAELLE, "Bei diesem Steuerfall geht eine Korrektur nur an der Rechnung selbst."),
    priceMode: z.enum(PRICE_MODES),
    /** Beträge ohne Vorzeichen, je Steuersatz mindestens eine Zeile */
    lines: z
      .array(
        z.object({
          description: z.string().trim().min(1, "Bezeichnung fehlt").max(500),
          amount: inCents(z.int().min(1, "Betrag fehlt").max(1_000_000_000_00)),
          taxRate: inBasisPoints(z.union([z.literal(0), z.literal(500), z.literal(700), z.literal(1600), z.literal(1900)])),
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

/** Genannte Rechnungen, die in OpenBuch stehen. Nummern früherer Programme können gleich lauten; es zählt, was zum Kunden oder zum Datum passt */
export async function eigeneRechnungen(
  q: Db | Tx,
  { contactId, concerns: genannt }: { contactId: string | null; concerns?: readonly { number: string; issueDate: string }[] | null },
): Promise<{ id: string; number: string }[]> {
  if (!genannt?.length) return [];
  const { id, number, kind, status, contactId: kunde, issueDate } = schema.invoices;
  const nummer = sql<string>`lower(${number})`;
  const rows = await q
    .select({ id, number: sql<string>`${number}`, nummer, kunde, issueDate })
    .from(schema.invoices)
    .where(
      and(
        eq(kind, "rechnung"),
        eq(status, "final"),
        inArray(
          nummer,
          genannt.map((r) => r.number.trim().toLowerCase()),
        ),
        or(contactId ? eq(kunde, contactId) : undefined, inArray(issueDate, [...new Set(genannt.map((r) => r.issueDate))])),
      ),
    )
    .orderBy(issueDate, number);
  const passt = (r: (typeof rows)[number]) =>
    r.kunde === contactId || genannt.some((g) => g.number.trim().toLowerCase() === r.nummer && g.issueDate === r.issueDate);
  return rows.filter(passt).map((r) => ({ id: r.id, number: r.number }));
}

const eigeneProblem = (eigene: readonly { number: string }[]): string =>
  `${eigene.map((r) => r.number).join(", ")} ${eigene.length === 1 ? "ist eine Rechnung" : "sind Rechnungen"} aus OpenBuch. Korrigiere ${eigene.length === 1 ? "sie" : "jede"} an der Rechnung selbst; bei einem Bonus über mehrere Rechnungen nenn nur den Zeitraum`;

/** Legt den Entwurf an; danach ist er eine Korrektur wie jede andere, mit Beträgen unter 0 */
export async function freieKorrekturAnlegen(actor: string, input: FreieKorrekturInput): Promise<{ id: string }> {
  const { lines, taxTreatment, priceMode, issueDate, serviceFrom, serviceTo, contactId, ...extras } = freieKorrekturSchema.parse(input);
  return withActor(actor, async (tx) => {
    await assertCustomer(tx, contactId);
    const eigene = await eigeneRechnungen(tx, { contactId, concerns: extras.concerns });
    if (eigene.length > 0) throw new InvoiceError(`${eigeneProblem(eigene)}.`);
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
  const eigene = await eigeneRechnungen(q, { contactId: invoice.contactId, concerns: betrifft });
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
  const saetze = await q.selectDistinct({ satz: schema.invoiceLines.taxRate }).from(schema.invoiceLines).where(eq(schema.invoiceLines.invoiceId, invoice.id));
  const satzProblem = umsatzSatzProblem(
    saetze.map((s) => s.satz),
    tag,
  );
  return [
    ...(satzProblem ? [satzProblem] : []),
    ...outgoingTaxIssues(taxTreatment, taxDetails, company.kleinunternehmer, land.inland, amLeistungstag),
    ...(betrifft.length === 0 && !serviceFrom && !serviceTo ? ["Nenne die betroffenen Rechnungen oder den Zeitraum"] : []),
    ...(eigene.length > 0 ? [eigeneProblem(eigene)] : []),
    ...(spaeter ? [`Die Rechnung ${spaeter.number} vom ${datumDeutsch(spaeter.issueDate)} ist jünger als die Korrektur`] : []),
  ];
}

/** Grund einer Korrektur beim Festschreiben ins Protokoll; beim Storno hält ihn cancelInvoice fest */
export async function korrekturGrundFesthalten(tx: Tx, { id, kind }: Pick<Invoice, "id" | "kind">): Promise<void> {
  if (kind === "korrektur") await stornoGrundFesthalten(tx, "rechnung", id, (await rechnungsangaben(tx, id)).reason ?? "");
}
