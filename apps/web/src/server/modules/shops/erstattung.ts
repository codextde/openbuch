import { type BasisPoints, type Cents, formatEuro, TAX_TREATMENTS } from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import { formatDate } from "../../../lib/format.ts";
import { db, schema } from "../../db/index.ts";
import type { ShopDaten, VorgangFreigabe } from "../../db/openbuch/shops.ts";
import { today } from "../../today.ts";
import { periodReported } from "../buchhaltung/index.ts";
import {
  cancelInvoice,
  createDraft,
  einnahmeErfassen,
  finalizeInvoice,
  findInvoiceByReference,
  getInvoice,
  type Invoice,
  OHNE_UMSATZSTAND,
  type UmsatzStand,
  withDraftVersion,
} from "../rechnungen/index.ts";
import { GEMELDET_ERSTATTUNG, kennungVon, nurEigenerEntwurf, quelleVon, type Shop, SHOP_ACTOR, type Vorgang, VorgangProblem } from "./vorgang.ts";

/*
 * Erstattung zu einer übernommenen Bestellung (§ 17 UStG): ganz erstattet storniert die Rechnung, ein Teil wird eine Korrektur mit den
 * Sätzen des Shops, und zu einem Sammelbeleg gehört eine Einnahmenminderung. Jeder Weg findet einen Beleg aus einem abgebrochenen Lauf wieder.
 */

export const AUFTEILUNG_OFFEN = "Der Shop nennt nur den erstatteten Betrag, die Bestellung hat mehrere Steuersätze. Wähle, auf welchen Satz er entfällt.";
/** Sätze anderer Länder: Zur Wahl steht nur die Aufteilung */
export const AUFTEILUNG_ANTEILIG =
  "Der Shop nennt nur den erstatteten Betrag, die Bestellung hat mehrere Steuersätze. Teil ihn anteilig auf oder buche von Hand.";

type Teil = { satz: BasisPoints; brutto: Cents };
type Daten = Extract<ShopDaten, { art: "erstattung" }>;

/** Anteilig nach den Beträgen der Bestellung; der letzte Satz bekommt, was beim Runden übrig ist */
export function anteilig(brutto: Cents, saetze: readonly Teil[]): Teil[] {
  const gesamt = saetze.reduce((s, t) => s + t.brutto, 0);
  const teile = saetze.slice(0, -1).map((t) => ({ satz: t.satz, brutto: Math.round((brutto * t.brutto) / gesamt) }));
  return [...teile, { satz: saetze.at(-1)!.satz, brutto: brutto - teile.reduce((s, t) => s + t.brutto, 0) }].filter((t) => t.brutto !== 0);
}

export function teileDerErstattung({ erstattung: e, saetze }: Daten, freigabe: VorgangFreigabe | null): Teil[] {
  if (e.teile) return e.teile;
  if (freigabe === "anteilig") return anteilig(e.brutto, saetze);
  const satz = freigabe === "satz_19" ? 1900 : freigabe === "satz_7" ? 700 : null;
  if (satz !== null && saetze.some((s) => s.satz === satz)) return [{ satz, brutto: e.brutto }];
  throw new VorgangProblem(saetze.every((s) => s.satz === 1900 || s.satz === 700) ? AUFTEILUNG_OFFEN : AUFTEILUNG_ANTEILIG);
}

/** Wie bei einer Bestellung: Ein gemeldeter Zeitraum ändert sich nur, wenn jemand zustimmt */
async function zeitraumPruefen(vorgang: Vorgang, tag: string): Promise<void> {
  if (!vorgang.trotzMeldung && (await periodReported(db, tag))) throw new VorgangProblem(GEMELDET_ERSTATTUNG);
}

/** Storno oder Korrekturen, die es zu der Rechnung schon gibt */
async function folgebelege(invoiceId: string) {
  const i = schema.invoices;
  return db.select({ id: i.id, kind: i.kind, status: i.status, gross: i.gross }).from(i).where(eq(i.correctsId, invoiceId));
}

const referenzVon = (shop: Shop, vorgang: Vorgang) => ({ externalSource: quelleVon(shop), externalId: `erstattung-${vorgang.externId}` });

/** `vorhanden` ist der Entwurf aus einem abgebrochenen Lauf */
async function korrektur(shop: Shop, vorgang: Vorgang, daten: Daten, original: Invoice, vorhanden: Invoice | null, umsatzStand: UmsatzStand): Promise<string> {
  const { erstattung: e } = daten;
  const entwurf =
    vorhanden ??
    (await createDraft(
      SHOP_ACTOR,
      {
        contactId: original.contactId,
        issueDate: today(),
        serviceFrom: original.serviceFrom,
        serviceTo: original.serviceTo,
        paymentTermDays: 0,
        skonto: [],
        format: original.format,
        note: `Erstattung vom ${formatDate(e.datum)} zur Bestellung ${vorgang.nummer}.`,
        buyerOrderReference: original.buyerOrderReference,
        taxTreatment: original.taxTreatment,
        exemptionReason: original.exemptionReason,
        taxDetails: original.taxDetails,
        priceMode: TAX_TREATMENTS[original.taxTreatment].showsVat ? "brutto" : "netto",
        language: original.language,
        lines: teileDerErstattung(daten, vorgang.freigabe).map((t) => ({
          description: e.grund ? `Erstattung: ${e.grund.slice(0, 400)}` : "Erstattung",
          quantity: 1000,
          unit: "Stk.",
          unitPrice: -t.brutto,
          taxRate: t.satz,
        })),
      },
      { kind: "korrektur", correctsId: original.id, ...referenzVon(shop, vorgang) },
    ));
  const { version } = await withDraftVersion("rechnung", entwurf.id, () => nurEigenerEntwurf(entwurf.id));
  return (await finalizeInvoice(SHOP_ACTOR, entwurf.id, umsatzStand, undefined, version ?? undefined)).id;
}

async function zurRechnung(shop: Shop, vorgang: Vorgang, daten: Daten, original: Invoice): Promise<string> {
  // Vor dem Vergleich mit der Rechnung: Eine schon festgeschriebene Korrektur zählte sonst doppelt
  const vorhanden = await findInvoiceByReference(referenzVon(shop, vorgang));
  if (vorhanden?.status === "final") return vorhanden.id;
  const bisher = await folgebelege(original.id);
  const storno = bisher.find((b) => b.kind === "storno" && b.status === "final");
  const { brutto } = daten.erstattung;
  // Storniert hat sie ein abgebrochener Lauf oder eine Person; dann gehört die Erstattung zu diesem Storno
  if (storno) return storno.id;
  await zeitraumPruefen(vorgang, today());
  const korrigiert = bisher.filter((b) => b.kind === "korrektur" && b.status === "final").reduce((s, b) => s - b.gross, 0);
  if (brutto === original.gross && korrigiert === 0)
    return (await cancelInvoice(SHOP_ACTOR, original.id, today(), `Bestellung ${vorgang.nummer} am ${formatDate(daten.erstattung.datum)} erstattet`)).id;
  if (brutto + korrigiert > original.gross)
    throw new VorgangProblem(`Erstattet sind mehr als die ${formatEuro(original.gross)} der Rechnung. Prüf die Korrekturen zu ihr.`);
  return korrektur(shop, vorgang, daten, original, vorhanden, OHNE_UMSATZSTAND);
}

/** Der Sammelbeleg bleibt, die Minderung bezieht sich auf ihn, ganz erstattet als Storno; ihre Nummer trägt die Kennung der Erstattung */
async function zumSammelbeleg(shop: Shop, vorgang: Vorgang, daten: Daten, original: Invoice, umsatzStand: UmsatzStand): Promise<string> {
  const nummer = `${kennungVon(shop)}-${vorgang.externId}`.toUpperCase();
  const i = schema.invoices;
  const [vorhanden] = await db
    .select({ id: i.id })
    .from(i)
    .where(and(eq(i.number, nummer), eq(i.correctsId, original.id), sql`${i.status} = 'final'`));
  if (vorhanden) return vorhanden.id;
  const { erstattung: e } = daten;
  const datum = [e.datum, original.issueDate].sort().at(-1)!;
  await zeitraumPruefen(vorgang, datum);
  const { id } = await einnahmeErfassen(
    SHOP_ACTOR,
    "OpenBuch",
    {
      art: "minderung",
      bezugId: original.id,
      nummer,
      datum,
      kontaktId: null,
      wofuer: `Erstattung zur Bestellung ${vorgang.nummer} im Shop ${shop.name}${e.grund ? `: ${e.grund}` : ""}`.slice(0, 300),
      behandlung: original.taxTreatment === "kleinunternehmer" ? "kleinunternehmer" : "regulaer",
      betraege: teileDerErstattung(daten, vorgang.freigabe) as Parameters<typeof einnahmeErfassen>[2]["betraege"],
    },
    null,
    umsatzStand,
  );
  return id;
}

export async function erstattungBuchen(shop: Shop, vorgang: Vorgang, daten: Daten, originalId: string, umsatzStand: UmsatzStand): Promise<string> {
  const gefunden = await getInvoice(originalId);
  if (!gefunden) throw new VorgangProblem("Den Beleg der Bestellung gibt es nicht mehr.");
  const original = gefunden.invoice;
  return original.externalSource === quelleVon(shop)
    ? zurRechnung(shop, vorgang, daten, original)
    : zumSammelbeleg(shop, vorgang, daten, original, umsatzStand);
}
