import type { RechnungsBetraege } from "./zahlbetrag.ts";
import {
  aktiveBankverbindungen,
  compactIban,
  type GeltendeIban,
  geltendeIban,
  type IbanEntscheidung,
  type IbanQuellen,
  type KontaktBankverbindung,
} from "@haben/core";
import { eq, inArray, sql } from "drizzle-orm";
import { zugangName } from "../../zugang-name.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { skontoText, zahlungsangabenZu } from "./zahlungsangaben.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";

/** Woher eine IBAN stammt, die am Beleg steht: „eingegeben“ hat sie jemand von Hand eingetragen */
export type IbanAmBeleg = "e-rechnung" | "girocode" | "ki" | "eingegeben";

/** Woher Haben das Konto eines Lieferanten kennt */
export interface DocumentPayee {
  /** Aktive Bankverbindungen im Kontakt des Lieferanten, die bevorzugte zuerst (#915) */
  bankverbindungen: readonly KontaktBankverbindung[];
  /** Im Kontakt deaktivierte IBANs: An sie geht nichts mehr */
  deaktivierteIbans: readonly string[];
  /** IBAN aus der E-Rechnung (BT-84) oder am Beleg eingetragen */
  einvoiceIban: string | null;
  ibanAmBeleg: IbanAmBeleg;
  /** Zahlungsbedingungen der E-Rechnung (BT-20), darin ggf. Skonto */
  paymentTerms: string | null;
  /** Gesamtbetrag (BT-112) und Zahlbetrag (BT-115) der E-Rechnung in Cent; null bei Fremdwährung, der Beleg steht in Euro */
  betraege: RechnungsBetraege | null;
  /** EndToEndIds der SEPA-Überweisungen, die Haben für den Beleg erzeugt hat */
  references: string[];
  /** IBANs, auf die diese Überweisungen gingen */
  transferIbans: string[];
}

const blankToNull = (value: string | null | undefined) => (value && value.trim() !== "" ? compactIban(value) : null);

/** Eine am Beleg eingetragene IBAN kann aus der Auslesung übernommen sein */
function herkunft(eingetragen: string | undefined, gelesen: Record<"einvoiceIban" | "girocodeIban" | "kiIban", string | null>): IbanAmBeleg {
  if (!eingetragen || eingetragen === blankToNull(gelesen.einvoiceIban)) return "e-rechnung";
  if (eingetragen === blankToNull(gelesen.girocodeIban)) return "girocode";
  return eingetragen === blankToNull(gelesen.kiIban) ? "ki" : "eingegeben";
}

/**
 * Konto und Überweisungsreferenzen je Beleg: für die SEPA-Datei und für die Zuordnung im Bankabgleich. Die E-Rechnung
 * steht so, wie sie gelesen wurde, in `documents.extraction` (IncomingInvoice aus @haben/dokumente).
 */
export async function documentPayees(ids: string[], q: Db | Tx = db): Promise<Map<string, DocumentPayee>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({
      id: schema.documents.id,
      contactIban: schema.contacts.iban,
      bankverbindungen: schema.contacts.bankverbindungen,
      einvoiceIban: sql<
        string | null
      >`case when ${schema.documents.extractedBy} in ('zugferd', 'xrechnung') then ${schema.documents.extraction} ->> 'iban' end`,
      girocodeIban: sql<string | null>`${schema.documents.extraction} -> 'girocode' ->> 'iban'`,
      kiIban: sql<string | null>`case when ${schema.documents.extractedBy} = 'ki' then ${schema.documents.extraction} ->> 'lieferantIban' end`,
      paymentTerms: sql<
        string | null
      >`case when ${schema.documents.extractedBy} in ('zugferd', 'xrechnung') then ${schema.documents.extraction} ->> 'paymentTerms' end`,
      betraege: sql<RechnungsBetraege | null>`case when ${schema.documents.extractedBy} in ('zugferd', 'xrechnung')
        and ${schema.documents.currency} = 'EUR' and ${schema.documents.extraction} ->> 'currency' = 'EUR'
        and ${schema.documents.extraction} ->> 'gross' is not null and ${schema.documents.extraction} ->> 'duePayable' is not null
        then jsonb_build_object('gross', ${schema.documents.extraction} -> 'gross', 'duePayable', ${schema.documents.extraction} -> 'duePayable') end`,
    })
    .from(schema.documents)
    .leftJoin(schema.contacts, eq(schema.contacts.id, heutigerKontakt(schema.documents.id, schema.documents.supplierContactId)))
    .where(inArray(schema.documents.id, ids));
  const angaben = await zahlungsangabenZu(ids, q);
  const items = await q
    .select({ documentId: schema.sepaTransferItems.documentId, endToEndId: schema.sepaTransferItems.endToEndId, iban: schema.sepaTransferItems.creditorIban })
    .from(schema.sepaTransferItems)
    .where(inArray(schema.sepaTransferItems.documentId, ids));
  return new Map(
    rows.map((r) => {
      const own = items.filter((i) => i.documentId === r.id);
      return [
        r.id,
        {
          bankverbindungen: aktiveBankverbindungen({ iban: r.contactIban, bankverbindungen: r.bankverbindungen }),
          deaktivierteIbans: (r.bankverbindungen ?? []).filter((b) => !b.aktiv).map((b) => b.iban),
          // Am Beleg eingetragen geht vor der E-Rechnung; gegen den Kontakt geprüft wird beides gleich
          einvoiceIban: angaben.get(r.id)?.iban || blankToNull(r.einvoiceIban),
          ibanAmBeleg: herkunft(angaben.get(r.id)?.iban, r),
          paymentTerms: skontoText(angaben.get(r.id)) ?? r.paymentTerms,
          betraege: r.betraege,
          references: own.map((i) => i.endToEndId),
          transferIbans: [...new Set(own.map((i) => i.iban))],
        },
      ];
    }),
  );
}

/** Was der Abgleich der IBAN (ibanAbgleich, geltendeIban in @haben/core) vom Lieferanten braucht */
export function ibanQuellen(payee: DocumentPayee | undefined): IbanQuellen {
  const bekannt = payee?.bankverbindungen ?? [];
  return {
    kontaktIban: bekannt.find((b) => b.bevorzugt)?.iban ?? null,
    weitereIbans: bekannt.filter((b) => !b.bevorzugt).map((b) => b.iban),
    deaktivierteIbans: payee?.deaktivierteIbans ?? [],
    rechnungsIban: payee?.einvoiceIban ?? null,
  };
}

/** Entscheidungen je Beleg, mit dem Namen der Person (sonst ihrer Kennung) */
export async function ibanDecisions(ids: string[], q: Db | Tx = db): Promise<Map<string, IbanEntscheidung[]>> {
  if (ids.length === 0) return new Map();
  const rows = await q
    .select({
      documentId: schema.documentIbanDecisions.documentId,
      kontaktIban: schema.documentIbanDecisions.kontaktIban,
      rechnungsIban: schema.documentIbanDecisions.rechnungsIban,
      wahl: schema.documentIbanDecisions.wahl,
      am: schema.documentIbanDecisions.createdAt,
      decidedBy: schema.documentIbanDecisions.decidedBy,
      name: zugangName(schema.documentIbanDecisions.decidedBy),
    })
    .from(schema.documentIbanDecisions)
    .leftJoin(schema.user, eq(schema.user.id, schema.documentIbanDecisions.decidedBy))
    .where(inArray(schema.documentIbanDecisions.documentId, ids));
  const map = new Map<string, IbanEntscheidung[]>();
  for (const { documentId, decidedBy, name, ...e } of rows) map.set(documentId, [...(map.get(documentId) ?? []), { ...e, von: name ?? decidedBy }]);
  // Wer die IBAN selbst am Beleg einträgt, hat sie bestätigt; kennt der Kontakt eine andere, ist weiter zu entscheiden
  for (const [documentId, { iban, stand, von }] of await zahlungsangabenZu(ids, q)) {
    if (iban && !map.get(documentId)?.some((e) => e.rechnungsIban === iban))
      map.set(documentId, [...(map.get(documentId) ?? []), { kontaktIban: null, rechnungsIban: iban, wahl: "e-rechnung", am: stand, von }]);
  }
  return map;
}

/**
 * IBANs, die der Bankabgleich als IBAN des Lieferanten wertet: alle aktiven des Kontakts, die der E-Rechnung nur nach derselben
 * Regel wie für die SEPA-Datei (geltendeIban, #410), und die IBANs tatsächlich erzeugter Überweisungen. Eine abweichende
 * oder unbestätigte IBAN aus der E-Rechnung soll eine Zahlung auf ein ausgetauschtes Konto nicht vertrauenswürdig
 * aussehen lassen (#486).
 */
export function payeeIbans(payee: DocumentPayee | undefined, decisions: IbanEntscheidung[]): string[] {
  if (!payee) return [];
  const geltend = geltendeIban(ibanQuellen(payee), decisions).iban;
  return [...new Set([...payee.bankverbindungen.map((b) => b.iban), geltend, ...payee.transferIbans].filter((i) => i !== null))];
}

const IBAN_AM_BELEG: Record<IbanAmBeleg, string> = {
  "e-rechnung": "IBAN der E-Rechnung nur für diesen Beleg",
  girocode: "IBAN aus dem GiroCode, nur für diesen Beleg",
  ki: "vom Beleg gelesene IBAN, nur für diesen Beleg",
  eingegeben: "von Hand eingetragene IBAN, nur für diesen Beleg",
};

/** Dass am Beleg jemand entschieden hat, wohin das Geld geht */
export function entscheidungsHinweis(
  { entschieden, entfallen, herkunft }: GeltendeIban & { iban: string },
  konto: KontaktBankverbindung | undefined,
  amBeleg: IbanAmBeleg,
): string | null {
  if (!entschieden) return null;
  if (entfallen) return "Die am Beleg gewählte Bankverbindung gilt nicht mehr, es gilt die bevorzugte des Kontakts";
  return `Am Beleg entschieden: ${herkunft === "e-rechnung" ? IBAN_AM_BELEG[amBeleg] : konto?.bezeichnung || "IBAN des Kontakts"}`;
}
