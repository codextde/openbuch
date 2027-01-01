import {
  addDays,
  type Cents,
  inCents,
  kalenderjahr,
  netOf,
  type OutgoingTaxDetails,
  TAX_RATES,
  taxIncluded,
  TAX_TREATMENTS,
  type BasisPoints,
} from "@haben/core";
import { blattPdf, type IncomingInvoice } from "@haben/dokumente";
import { and, desc, eq, isNotNull, like, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { formatDate } from "../../../../lib/format.ts";
import { land } from "../../../../lib/land.ts";
import { db, schema, type Tx } from "../../../db/index.ts";
import { today } from "../../../today.ts";
import { openBooks } from "../../buchhaltung/index.ts";
import { insertContact, loadCompany, sellerIssues } from "../../stammdaten/index.ts";
import { withActor } from "../../../db/actor.ts";
import { pruefeEuSchwelle } from "../eu-schwelle.ts";
import { adoptForeignCorrection } from "../fremdkorrektur-uebernommen.ts";
import { assertForeignNumberingCurrent, raiseCounterForForeignNumber } from "../fremdnummer-kreis.ts";
import { adoptForeignInvoice } from "../fremdrechnung.ts";
import { TREATMENTS_OF_CATEGORY } from "../fremdrechnung-kategorien.ts";
import { rebuild } from "../fremdrechnung-steuer.ts";
import { adoptForeignCancellation, taxesOf } from "../fremdstorno.ts";
import { hebtGanzAuf } from "../fremdstorno-pruefung.ts";
import { sichtbareNummer } from "../fremdrechnung-zeichen.ts";
import { fremdNummerSchema, type NachDemBuchen } from "../fremdsystem.ts";
import { InvoiceError } from "../invoice-error.ts";
import { postInvoice } from "../invoice-replacement-posting.ts";
import { correctionBasis } from "../invoice-taxes.ts";
import { pruefeErloeskonten } from "../rechnungs-erloeskonten.ts";
import { createTakenOverInvoice, postForeignInvoice } from "../rechnung-uebernehmen.ts";
import type { UmsatzStand } from "../umsatzgrenze.ts";
import { versteuerungIssues } from "../versteuerung-pruefung.ts";

/*
 * Einnahme ohne eigene Rechnung und ihre Minderung. Beides läuft auf dem Weg der Rechnungen aus einem Fremdsystem: Forderung,
 * Umsatzsteuer, Voranmeldung und Bankabgleich gelten wie dort. Fehlt eine Datei, schreibt OpenBuch einen Eigenbeleg, damit
 * keine Buchung ohne Beleg bleibt (GoBD, Rz. 61).
 */

const BEHANDLUNGEN = ["regulaer", "steuerfrei", "steuerfrei_vorsteuer", "nicht_steuerbar", "kleinunternehmer"] as const;

const zeile = z.object({
  satz: z.union(TAX_RATES.map((r) => z.literal(r)) as unknown as [z.ZodLiteral<BasisPoints>, z.ZodLiteral<BasisPoints>]),
  brutto: inCents(z.number().int().min(1).max(100_000_000_00)),
});

export const einnahmeSchema = z.object({
  art: z.enum(["einnahme", "minderung"]),
  /** Nur bei einer Minderung: die übernommene Rechnung oder Einnahme, die sie mindert; ohne steht sie für sich */
  bezugId: z.uuid().nullable().default(null),
  /** Leer: OpenBuch vergibt eine Nummer */
  nummer: z.union([z.literal(""), fremdNummerSchema]).default(""),
  datum: z.iso.date(),
  leistung: z.iso.date().nullable().default(null),
  /** null: der Sammelkontakt, etwa für Barverkäufe */
  kontaktId: z.uuid().nullable(),
  wofuer: z.string().trim().min(3, "Trag ein, wofür das Geld ist.").max(300),
  behandlung: z.enum(BEHANDLUNGEN),
  vorschrift: z.string().trim().max(500).default(""),
  betraege: z
    .array(zeile)
    .min(1, "Trag einen Betrag ein.")
    .max(TAX_RATES.length)
    .refine((b) => new Set(b.map((x) => x.satz)).size === b.length, "Jeder Steuersatz darf nur einmal vorkommen."),
  ownAccountId: z.uuid().nullable().default(null),
  bestaetigt: z
    .strictObject({ umsatz: z.number().int(), rechnung: z.number().int(), grenze: z.number().int(), vorjahresumsatz: z.number().int().optional() })
    .optional(),
});
export type EinnahmeInput = z.input<typeof einnahmeSchema>;
type Einnahme = z.output<typeof einnahmeSchema>;

const NAME = { einnahme: "Einnahme", minderung: "Einnahmenminderung" } as const;
const KENNUNG = { einnahme: "EIN", minderung: "MIN" } as const;

const steuern = (e: Einnahme) =>
  [...e.betraege]
    .sort((a, b) => b.satz - a.satz)
    .map(({ satz, brutto }) => {
      const net = netOf(brutto, satz, "brutto");
      return { rate: satz, net, tax: brutto - net };
    });

const EU_PRIVATKUNDE: OutgoingTaxDetails = {
  exemption: null,
  ancillary: null,
  foreignPlace: null,
  assetDisposal: false,
  euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" },
};

const euro = (cents: Cents) => `${(cents / 100).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

/** Nächste freie Nummer wie „EIN-2026-0007“; vergeben zwei gleichzeitig dieselbe, lehnt die Datenbank die zweite ab */
async function naechsteNummer(e: Einnahme): Promise<string> {
  const anfang = `${KENNUNG[e.art]}-${kalenderjahr(e.datum)}-`;
  const { number } = schema.invoices;
  const [letzte] = await db
    .select({ number })
    .from(schema.invoices)
    .where(and(like(number, `${anfang}%`), sql`${number} ~ ${`^${anfang}[0-9]+$`}`))
    .orderBy(desc(sql`length(${number})`), desc(number))
    .limit(1);
  return `${anfang}${String(Number(letzte?.number?.slice(anfang.length) ?? 0) + 1).padStart(4, "0")}`;
}

/** Der älteste Sammelkontakt, etwa für Barverkäufe; gibt es keinen, entsteht „Diverse Kunden“ */
export async function sammelkontakt(actor: string): Promise<string> {
  const { contacts } = schema;
  const [da] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.isSammelkontakt, true), sql`${contacts.archivedAt} is null`))
    .orderBy(contacts.createdAt)
    .limit(1);
  if (da) return da.id;
  const leer = { kundennummer: "", strasse: "", plz: "", ort: "", land: land.inland, email: "", ustId: "", leitwegId: "", defaultFormat: null };
  return withActor(actor, async (tx) => (await insertContact(tx, { ...leer, name: "Diverse Kunden", isCustomer: true, isSammelkontakt: true })).id);
}

async function eigenbeleg(e: Einnahme, nummer: string, kunde: string, bezug: string | null, wer: string, zeilen = steuern(e)): Promise<Uint8Array> {
  const satz = (rate: number) => (e.behandlung === "regulaer" ? ` zu ${rate / 100} %` : "");
  return blattPdf({
    titel: `Eigenbeleg über eine ${NAME[e.art]}`,
    firma: await loadCompany(),
    angaben: [
      { name: "Nummer", wert: nummer },
      { name: "Datum", wert: formatDate(e.datum) },
      ...(e.leistung ? [{ name: "Leistung am", wert: formatDate(e.leistung) }] : []),
      { name: "Kunde", wert: kunde },
      ...(bezug ? [{ name: "Mindert", wert: bezug }] : []),
      { name: "Wofür", wert: e.wofuer },
      ...zeilen.map((z) => ({ name: `Netto${satz(z.rate)}`, wert: euro(z.net) })),
      ...zeilen.filter((z) => z.tax !== 0).map((z) => ({ name: `Umsatzsteuer${satz(z.rate)}`, wert: euro(z.tax) })),
      { name: "Gesamt", wert: euro(zeilen.reduce((s, z) => s + z.net + z.tax, 0)) },
      ...(e.behandlung === "regulaer" ? [] : [{ name: "Umsatzsteuer", wert: [TAX_TREATMENTS[e.behandlung].kurz, e.vorschrift].filter(Boolean).join(" · ") }]),
      { name: "Erfasst von", wert: wer },
    ],
    stand: today(),
  });
}

/** Rechnungen und Einnahmen, die sich hier mindern lassen; eigene Rechnungen korrigiert man an der Rechnung selbst */
export async function minderbareEinnahmen() {
  const { invoices } = schema;
  const storniert = db
    .select({ id: invoices.correctsId })
    .from(invoices)
    .where(and(eq(invoices.kind, "storno"), isNotNull(invoices.correctsId)));
  return db
    .select({ id: invoices.id, number: invoices.number, issueDate: invoices.issueDate, gross: invoices.gross, taxTreatment: invoices.taxTreatment })
    .from(invoices)
    .where(
      and(eq(invoices.status, "final"), eq(invoices.kind, "rechnung"), eq(invoices.externalSource, schema.FREMDSYSTEM), notInArray(invoices.id, storniert)),
    )
    .orderBy(desc(invoices.issueDate), desc(invoices.number))
    .limit(500);
}

/** Woher eine Einnahme ohne Formular kommt, etwa aus einem Webshop */
export interface Herkunft {
  hinweis?: string;
  /** Verkäufe mit deutscher Steuer an Privatkunden in diesem EU-Land: Der Beleg nennt es und zählt zur Schwelle von 10.000 € (§ 3c Abs. 4 UStG) */
  euPrivatLand?: string | null;
  bezahlt?: { via: string; on: string };
  /** Läuft in der Transaktion der Buchung vor dem ersten Schreiben, etwa um zu sperren, was sie abhakt */
  vorab?: (tx: Tx) => Promise<void>;
}

export async function einnahmeErfassen(
  actor: string,
  wer: string,
  raw: EinnahmeInput,
  file: Uint8Array | null,
  umsatzStand: UmsatzStand,
  /** Läuft in der Transaktion der Buchung, etwa um den Termin einer wiederkehrenden Einnahme abzuhaken */
  danach?: NachDemBuchen,
  herkunft: Herkunft = {},
): Promise<{ id: string; nummer: string }> {
  const e = einnahmeSchema.parse(raw);
  if (e.datum > today()) throw new InvoiceError("Das Datum liegt in der Zukunft.");
  if (e.behandlung !== "regulaer" && e.betraege.some((b) => b.satz !== 0)) throw new InvoiceError("Ohne Umsatzsteuer gibt es nur den Satz 0 %.");
  const nummer = e.nummer || (await naechsteNummer(e));
  if (e.art === "minderung" && e.bezugId) return { id: await minderungMitBezug(actor, wer, e, e.bezugId, nummer, file, danach), nummer };
  const kontaktId = e.kontaktId ?? (await sammelkontakt(actor));
  const [kontakt] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, kontaktId));
  if (!kontakt) throw new InvoiceError("Der Kunde fehlt.", { felder: ["kontaktId"] });
  const pdf = file ?? (await eigenbeleg(e, nummer, kontakt.name, null, wer));
  if (e.art === "minderung") return { id: await minderungOhneBezug(actor, e, kontakt, nummer, pdf), nummer };
  const { id } = await adoptForeignInvoice(
    actor,
    {
      number: nummer,
      issueDate: e.datum,
      dueDate: addDays(e.datum, 14),
      serviceFrom: e.leistung,
      serviceTo: e.leistung,
      contactId: kontaktId,
      taxTreatment: e.behandlung,
      exemptionReason: e.vorschrift,
      taxDetails: herkunft.euPrivatLand ? EU_PRIVATKUNDE : null,
      taxes: steuern(e),
      bestaetigt: e.bestaetigt,
    },
    pdf,
    umsatzStand,
    null,
    danach,
    async (tx, { beleg: { priceMode, ...beleg } }) => {
      await herkunft.vorab?.(tx);
      const contact = kaeuferIm(herkunft.euPrivatLand, beleg.contact);
      if (herkunft.euPrivatLand)
        await pruefeEuSchwelle(tx, { ...beleg, serviceDate: null, taxDetails: EU_PRIVATKUNDE, kind: "rechnung" }, contact, beleg.totals.net, beleg.company);
      // Erfasst ist der Bruttobetrag: So bleibt er auch, wenn eine Minderung die Steuer aus dem Rest rechnet
      const brutto = TAX_TREATMENTS[e.behandlung].showsVat;
      const lines = beleg.lines.map((l) => ({
        ...l,
        ...(brutto ? { unitPrice: e.betraege.find((b) => b.satz === l.taxRate)!.brutto } : {}),
        description: e.wofuer,
        ownAccountId: e.ownAccountId,
      }));
      await pruefeErloeskonten(tx, { taxTreatment: e.behandlung, lines } as unknown as Parameters<typeof pruefeErloeskonten>[1], lines as never, null);
      const note = herkunft.hinweis ?? hinweis(e, file);
      return {
        beleg: { ...beleg, contact, priceMode: brutto ? ("brutto" as const) : priceMode, lines, note, bezahlt: herkunft.bezahlt },
        description: `Einnahme ${nummer} · ${kontakt.name}`,
      };
    },
  );
  return { id, nummer };
}

/** Der Sammelkontakt als Käufer in einem anderen Land; seine eigene Anschrift gehört nicht dazu */
const kaeuferIm = (land: string | null | undefined, contact: typeof schema.contacts.$inferSelect): typeof schema.contacts.$inferSelect =>
  land ? { ...contact, land, strasse: "", adresszusatz: "", plz: "", ort: "", vatTerritory: null } : contact;

const hinweis = (e: Einnahme, file: Uint8Array | null) =>
  `${NAME[e.art]} ohne eigene Rechnung, von Hand erfasst: ${e.wofuer}.${file ? "" : " Das PDF ist ein Eigenbeleg."}`;

/**
 * Minderung einer übernommenen Rechnung oder Einnahme. Die Angaben kommen aus dem Formular statt aus einer E-Rechnung (BE-115);
 * dieselben Prüfungen wie dort: Behandlung und Sätze der Rechnung, nicht unter 0, Steuer aus dem Gesamtstand (§ 17 UStG).
 * Hebt sie die Rechnung ganz auf, ist sie ein Storno.
 */
async function minderungMitBezug(
  actor: string,
  wer: string,
  e: Einnahme,
  bezugId: string,
  nummer: string,
  file: Uint8Array | null,
  danach?: NachDemBuchen,
): Promise<string> {
  const { invoices, contacts } = schema;
  const [bezug] = await db
    .select({ number: invoices.number, issueDate: invoices.issueDate, taxTreatment: invoices.taxTreatment, kunde: contacts.name })
    .from(invoices)
    .leftJoin(contacts, eq(contacts.id, invoices.contactId))
    .where(eq(invoices.id, bezugId));
  if (!bezug?.number) throw new InvoiceError("Die Rechnung, die gemindert wird, gibt es nicht mehr.", { felder: ["bezugId"] });
  if (bezug.taxTreatment !== e.behandlung)
    throw new InvoiceError(`Die Minderung folgt der Umsatzsteuer der Rechnung: ${TAX_TREATMENTS[bezug.taxTreatment].kurz}.`, { felder: ["behandlung"] });
  const category = Object.entries(TREATMENTS_OF_CATEGORY).find(([, treatments]) => treatments.includes(bezug.taxTreatment))![0];
  // Die Steuer der Minderung ist, was am Rest fehlt; für sich gerundet wiche sie bis zu einem Cent davon ab
  const { document: stand } = await correctionBasis(db, bezugId);
  const zeilen = e.betraege.map(({ satz, brutto }) => {
    const vorher = stand.find((t) => t.rate === satz) ?? { base: 0, tax: 0 };
    const steuer = taxIncluded(vorher.base + vorher.tax - brutto, satz) - vorher.tax;
    return { rate: satz, category, base: -brutto - steuer, tax: steuer };
  });
  const net = zeilen.reduce((s, t) => s + t.base, 0);
  const tax = zeilen.reduce((s, t) => s + t.tax, 0);
  const invoice: IncomingInvoice = {
    syntax: "cii",
    typeCode: "381",
    isCreditNote: true,
    number: nummer,
    issueDate: e.datum,
    currency: "EUR",
    seller: { name: "" },
    taxes: zeilen,
    net,
    tax,
    gross: net + tax,
    duePayable: net + tax,
    lines: [],
    precedingInvoices: [{ number: sichtbareNummer(bezug.number), issueDate: bezug.issueDate }],
  };
  const gemindert = zeilen.map((t) => ({ rate: t.rate, net: -t.base, tax: -t.tax }));
  const pdf = file ?? (await eigenbeleg(e, nummer, bezug.kunde ?? "", `${bezug.number} vom ${formatDate(bezug.issueDate)}`, wer, gemindert));
  const uebernehmen = hebtGanzAuf(zeilen, await taxesOf(db, bezugId)) ? adoptForeignCancellation : adoptForeignCorrection;
  return (await uebernehmen(actor, { invoiceId: bezugId, number: nummer, issueDate: e.datum }, pdf, { invoice, xml: null }, danach)).id;
}

/**
 * Minderung ohne Bezug, etwa ein Bonus oder eine Kulanzzahlung zu Verkäufen außerhalb von OpenBuch. Das Entgelt ist schon
 * vereinnahmt, also mindert erst die Rückzahlung die Steuer, bei Soll wie bei Ist (Abschn. 17.1 Abs. 2 Satz 3 UStAE).
 */
async function minderungOhneBezug(actor: string, e: Einnahme, contact: typeof schema.contacts.$inferSelect, nummer: string, pdf: Uint8Array): Promise<string> {
  const { id } = await postForeignInvoice(actor, pdf, async (tx: Tx) => {
    const company = await openBooks(tx);
    const issues = [...sellerIssues(company, false).map((i) => `Firmendaten: ${i}`), ...(await versteuerungIssues(company, e.datum, tx))];
    if (company.kleinunternehmer && e.behandlung === "regulaer") issues.push("als Kleinunternehmer ohne Umsatzsteuer erfassen");
    if (issues.length > 0) throw new InvoiceError(`Noch nicht bereit: ${issues.join(", ")}.`);
    const { totals, lines, priceMode } = rebuild(
      steuern(e).map((t) => ({ rate: t.rate, net: -t.net, tax: -t.tax })),
      nummer,
      "rechnung",
    );
    const numbering = await raiseCounterForForeignNumber(tx, nummer, e.datum);
    const korrektur = await createTakenOverInvoice(tx, {
      company,
      contact,
      number: nummer,
      issueDate: e.datum,
      dueDate: e.datum,
      paymentTermDays: 0,
      serviceFrom: e.leistung,
      serviceTo: e.leistung,
      serviceDate: e.leistung,
      taxTreatment: e.behandlung,
      exemptionReason: e.vorschrift,
      note: hinweis(e, pdf),
      priceMode,
      totals,
      lines: lines.map((l) => ({ ...l, description: e.wofuer })),
      original: pdf,
      xml: null,
      origin: { externalSource: schema.FREMDSYSTEM, externalId: nummer },
      korrektur: { correctsId: null },
    });
    await assertForeignNumberingCurrent(tx, numbering);
    await postInvoice(tx, korrektur, totals, company, undefined, `Einnahmenminderung ${nummer} · ${contact.name}`);
    return { id: korrektur.id };
  });
  return id;
}
