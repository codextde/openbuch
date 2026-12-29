import {
  ACCOUNTS,
  distribute,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  istSteuerkonto,
  type Kontenrahmen,
  leistungsdatum,
  personenkontenIm,
  PRIVATENTNAHME,
  revenueTaxCode,
  type TaxTreatment,
  voucherField,
} from "@haben/core";
import { type DatevBelegsatz, type DatevBelegsatzZeile, datevKonto, type DatevKontenangaben } from "@haben/import";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { datevDebitor, datevKreditor } from "../../db/openbuch/kontakte.ts";
import { ladeDatevKonten, ladeDatevOptionen } from "../auswertungen/index.ts";
import { type Belegposition, positionenJeBeleg } from "../belege/index.ts";
import { loadOwnAccountNumbers } from "../eigene-konten/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { groupBy } from "./group-by.ts";

/*
 * Rechnungsdaten zu den Belegbildern, wenn die Kanzlei bucht: je Konto und Steuersatz eine Zeile mit Brutto und einem Konto
 * als Vorschlag. Gebuchte Belege nennen das Konto ihrer Buchung, offene das der gewählten Kategorie.
 */

interface Vorgaben {
  kontenrahmen: Kontenrahmen;
  eigene: ReadonlyMap<string, string>;
  kostenstellen: ReadonlyMap<string, string>;
  konten: DatevKontenangaben;
  personenkonten: boolean;
}

export async function belegsatzVorgaben(year: number): Promise<Vorgaben> {
  const firma = await loadCompany();
  const { kontenrahmen } = firma;
  const [optionen, konten, eigene, kostenstellen] = await Promise.all([
    ladeDatevOptionen(),
    ladeDatevKonten(kontenrahmen),
    loadOwnAccountNumbers(),
    db.select({ id: schema.costCenters.id, code: schema.costCenters.code }).from(schema.costCenters),
  ]);
  return {
    kontenrahmen,
    eigene,
    kostenstellen: new Map(kostenstellen.map((k) => [k.id, k.code])),
    konten: { kontenlaenge: optionen.kontenlaenge, konten: new Map(konten.map((k) => [k.konto, k.ziel])) },
    personenkonten: personenkontenIm(firma.datevPersonenkontenAb, year),
  };
}

const personenkonto = (nummer: number | null | undefined, { konten, personenkonten }: Vorgaben) =>
  personenkonten && nummer ? datevKonto(String(nummer), konten) : null;

/** Das Schema verlangt eine Nummer; ohne Rechnungsnummer steht die Kennung des Belegs da */
const nummerOder = (nummer: string, id: string) => voucherField(nummer) || `ohne-Nr-${id.slice(0, 8)}`;

const HINWEIS_13B = {
  eu: "Paragraf 13b UStG, Leistung aus der EU: Die Steuer schuldet der Empfänger, Betrag netto",
  drittland: "Paragraf 13b UStG, Leistung aus dem Drittland: Die Steuer schuldet der Empfänger, Betrag netto",
  bau: "Paragraf 13b UStG, Bauleistung: Die Steuer schuldet der Empfänger, Betrag netto",
  ig_erwerb: "Innergemeinschaftlicher Erwerb: Die Steuer schuldet der Erwerber, Betrag netto",
} as const;

type Beleg = typeof schema.documents.$inferSelect;
type Betrag = typeof schema.documentAmounts.$inferSelect;

function kontoDerPosition({ category, ownAccountId }: Pick<Belegposition, "category" | "ownAccountId">, vorgaben: Vorgaben): string | null {
  const eigenes = ownAccountId ? vorgaben.eigene.get(ownAccountId) : undefined;
  if (eigenes) return datevKonto(eigenes, vorgaben.konten);
  // Bei einer Anlage steht das Konto erst mit der Art der Anlage fest
  if (!category || category === "anlage" || !Object.hasOwn(EXPENSE_CATEGORIES, category)) return null;
  return datevKonto(EXPENSE_CATEGORIES[category as ExpenseCategory][vorgaben.kontenrahmen], vorgaben.konten);
}

function belegZeilen(beleg: Beleg, positionen: readonly Belegposition[], betraege: readonly Betrag[], vorgaben: Vorgaben): DatevBelegsatzZeile[] {
  const text = beleg.supplierName || beleg.filename;
  const kopf = [
    beleg.reverseCharge ? HINWEIS_13B[beleg.reverseCharge] : null,
    beleg.currency === "EUR" ? null : `Rechnung in ${beleg.currency}, in Euro umgerechnet`,
    beleg.payment === "kasse" ? "bar bezahlt" : beleg.payment === "privat" ? "privat bezahlt" : null,
  ].filter((h) => h !== null);
  // Bei einer Abrechnung sind die Positionen nur die Aufstellung; gebucht wird die Differenz in den Beträgen (#3005)
  const quelle = beleg.abrechnung || positionen.length === 0 ? betraege.map((b) => ({ ...b, category: positionen[0]?.category ?? null })) : positionen;
  const zeilen = quelle.map((p) => {
    const position = p as Partial<Belegposition> & { category: string | null; taxRate: number; net: number; tax: number };
    return {
      konto: kontoDerPosition({ category: position.category as Belegposition["category"], ownAccountId: position.ownAccountId ?? null }, vorgaben),
      steuersatz: beleg.reverseCharge ? null : position.taxRate,
      kost1: position.kost1Id ? vorgaben.kostenstellen.get(position.kost1Id) : null,
      kost2: position.kost2Id ? vorgaben.kostenstellen.get(position.kost2Id) : null,
      betrag: position.net + (beleg.reverseCharge ? 0 : position.tax),
      hinweis: [
        ...kopf,
        position.category === PRIVATENTNAHME ? "Privatanteil" : position.category === "anlage" ? "Anlagegut" : null,
        position.description || null,
      ]
        .filter(Boolean)
        .join("; "),
    };
  });
  const zusammen = groupBy(zeilen, (z) => JSON.stringify([z.konto, z.steuersatz, z.kost1, z.kost2]));
  return [...zusammen.values()].map((gruppe) => ({
    ...gruppe[0]!,
    betrag: gruppe.reduce((s, z) => s + z.betrag, 0),
    buchungstext: text,
  }));
}

export async function belegsaetzeDerBelege(ids: string[], vorgaben: Vorgaben): Promise<Map<string, DatevBelegsatz>> {
  if (ids.length === 0) return new Map();
  const { documents, documentAmounts, contacts } = schema;
  const [zeilen, betraege, positionen] = await Promise.all([
    db
      .select({ beleg: documents, ort: contacts.ort, kreditorNr: contacts.kreditorNr })
      .from(documents)
      .leftJoin(contacts, eq(contacts.id, datevKreditor))
      .where(inArray(documents.id, ids)),
    db.select().from(documentAmounts).where(inArray(documentAmounts.documentId, ids)),
    positionenJeBeleg(ids),
  ]);
  const jeBeleg = groupBy(betraege, (b) => b.documentId);
  return new Map(
    zeilen.flatMap(({ beleg, ort, kreditorNr }) => {
      if (!beleg.documentDate) return [];
      const satz: DatevBelegsatz = {
        richtung: "eingang",
        datum: beleg.documentDate,
        nummer: nummerOder(beleg.invoiceNumber, beleg.id),
        leistungsdatum: leistungsdatum({ belegdatum: beleg.documentDate, leistungVon: beleg.serviceFrom, leistungBis: beleg.serviceTo }),
        faellig: beleg.dueDate,
        bezahltAm: beleg.payment === "bank" ? null : (beleg.paidAt ?? beleg.documentDate),
        partner: { name: beleg.supplierName, ort, kundennummer: null, ustId: beleg.supplierUstId || null, personenkonto: personenkonto(kreditorNr, vorgaben) },
        zeilen: belegZeilen(beleg, positionen.get(beleg.id) ?? [], jeBeleg.get(beleg.id) ?? [], vorgaben),
      };
      return [[beleg.id, satz] as const];
    }),
  );
}

/** Erlöskonten der eigenen Buchung je Steuerschlüssel; ohne Buchung leer */
async function erloeseJeRechnung(ids: string[]) {
  const { journalEntries, journalLines } = schema;
  const zeilen = await db
    .select({
      id: journalEntries.sourceId,
      kontenrahmen: journalEntries.kontenrahmen,
      account: journalLines.account,
      taxCode: journalLines.taxCode,
      debit: journalLines.debit,
      credit: journalLines.credit,
    })
    .from(journalEntries)
    .innerJoin(journalLines, eq(journalLines.entryId, journalEntries.id))
    .where(and(eq(journalEntries.sourceType, "invoice"), inArray(journalEntries.sourceId, ids), isNull(journalEntries.reversesId)));
  const erloese = zeilen.filter((z) => z.account !== ACCOUNTS[z.kontenrahmen].forderungen && !istSteuerkonto(z.kontenrahmen, z.account));
  return groupBy(erloese, (z) => z.id);
}

export async function belegsaetzeDerRechnungen(ids: string[], vorgaben: Vorgaben): Promise<Map<string, DatevBelegsatz>> {
  if (ids.length === 0) return new Map();
  const { invoices, invoiceTaxes, contacts } = schema;
  const [zeilen, steuern, erloese] = await Promise.all([
    db
      .select({
        id: invoices.id,
        nummer: invoices.number,
        datum: invoices.issueDate,
        von: invoices.serviceFrom,
        bis: invoices.serviceTo,
        tag: invoices.serviceDate,
        faellig: invoices.dueDate,
        bezahltAm: invoices.paidOn,
        behandlung: invoices.taxTreatment,
        gross: invoices.gross,
        buyer: invoices.buyer,
        debitorNr: contacts.debitorNr,
      })
      .from(invoices)
      .leftJoin(contacts, eq(contacts.id, datevDebitor))
      .where(inArray(invoices.id, ids)),
    db.select().from(invoiceTaxes).where(inArray(invoiceTaxes.invoiceId, ids)),
    erloeseJeRechnung(ids),
  ]);
  const steuernJe = groupBy(steuern, (s) => s.invoiceId);
  return new Map(
    zeilen.map((r) => {
      const saetze = steuernJe.get(r.id) ?? [];
      const text = r.buyer?.name || `Rechnung ${r.nummer ?? ""}`;
      const eigene = erloese.get(r.id) ?? [];
      const satz: DatevBelegsatz = {
        richtung: "ausgang",
        datum: r.datum,
        nummer: nummerOder(r.nummer ?? "", r.id),
        leistungsdatum: leistungsdatum({ belegdatum: r.datum, leistungVon: r.von, leistungBis: r.bis ?? r.tag }),
        faellig: r.faellig,
        bezahltAm: r.bezahltAm,
        partner: {
          name: r.buyer?.name ?? "",
          ort: r.buyer?.ort ?? null,
          kundennummer: r.buyer?.kundennummer || null,
          ustId: r.buyer?.ustId || null,
          personenkonto: personenkonto(r.debitorNr, vorgaben),
        },
        zeilen: saetze.flatMap((s) => {
          const code = saetze.length === 1 ? undefined : revenueTaxCode(s.rate, r.behandlung as TaxTreatment);
          const konten = [
            ...groupBy(
              eigene.filter((z) => code === undefined || z.taxCode === code),
              (z) => z.account,
            ),
          ]
            .map(([konto, teile]) => ({ konto, netto: teile.reduce((summe, z) => summe + z.credit - z.debit, 0) }))
            .filter((k) => k.netto !== 0);
          const passt = konten.length > 0 && konten.reduce((summe, k) => summe + k.netto, 0) === s.base;
          const anteile = passt ? konten : [{ konto: null, netto: s.base }];
          const steuer = distribute(
            s.tax,
            anteile.map((a) => Math.abs(a.netto)),
          );
          return anteile.map((a, i) => ({
            betrag: a.netto + steuer[i]!,
            konto: a.konto && datevKonto(a.konto, vorgaben.konten),
            steuersatz: s.rate,
            buchungstext: text,
          }));
        }),
      };
      return [r.id, satz] as const;
    }),
  );
}
