import { z } from "zod";
import { summeInCent, tagAus } from "../shops/betrag.ts";
import { type AmazonRechnungsdatei, amazonRechnungsdateien } from "./entpacken.ts";
import { type AmazonBusinessOptionen, type AmazonBusinessZugang, amazonBusinessHttp } from "./http.ts";

/*
 * Einkäufe bei Amazon Business: Umsätze aus der Reconciliation API (https://docs.business.amazon.com/docs/reconciliation-api-v1-reference),
 * die Rechnungen dazu als Report GET_AB_INVOICE_PDF aus der Document API. In Europa gehört eine Rechnung zu einer Lieferung.
 * Grenzen laut Doku: Umsätze 2/s, einen Report anfordern oder abholen 0,1/s (Vorrat 15); der Aufrufer nimmt deshalb je Lauf wenige.
 */

export interface AmazonEinkauf {
  /** Lieferung einer Bestellung: dazu gibt es eine Rechnung oder Gutschrift */
  bestellung: string;
  sendung: string;
  posten: string;
  art: "rechnung" | "gutschrift";
  /** Bei einer Gutschrift der Umsatz: Eine Lieferung kann mehrere haben, je Rückgabe eine. Leer bei der Rechnung, von der es nur eine gibt */
  umsatz: string;
  marktplatz: string;
  /** null: nennt Amazon beim Umsatz noch nicht */
  rechnungsnummer: string | null;
  verkaeufer: string;
  /** Cent, bei einer Gutschrift positiv */
  brutto: number;
  waehrung: string;
  /** Tag des Umsatzes in Deutschland */
  tag: string;
}

export type AmazonReportStand = { stand: "laeuft" } | { stand: "fertig"; dokument: string } | { stand: "leer" };

const text = z
  .string()
  .nullish()
  .transform((wert) => wert?.trim() ?? "");
const geld = z.looseObject({ currencyCode: z.string(), amount: z.union([z.string(), z.number()]).transform(String) });
const postenSchema = z.looseObject({ orderId: text, orderLineItemId: text, shipmentId: text, merchantLegalName: text, totalAmount: geld.nullish() });
const umsatzSchema = z.looseObject({
  marketplaceId: text,
  transactionId: text,
  transactionDate: z.string(),
  transactionType: z.string(),
  invoiceNumber: text,
  amount: geld.nullish(),
  transactionLineItems: z.array(postenSchema).nullish(),
});
type Umsatz = z.output<typeof umsatzSchema>;
const umsaetzeSchema = z.looseObject({ transactions: z.array(umsatzSchema), nextPageToken: z.string().nullish() });
const nummernSchema = z.looseObject({
  invoiceDetailsByOrderLineItems: z.array(
    z.looseObject({
      orderLineItem: z.looseObject({ orderId: text, shipmentId: text }).nullish(),
      invoiceDetails: z.array(z.looseObject({ invoiceNumber: text, invoiceType: text })).nullish(),
    }),
  ),
});
const reportSchema = z.looseObject({ processingStatus: z.string(), reportDocumentId: z.string().nullish() });

const UMSAETZE = "/reconciliation/2021-01-08/transactions";
const NUMMERN = "/reconciliation/2021-01-08/invoices";
const REPORTS = "/reports/2021-09-30";
/** Schutz gegen eine Endlosschleife; 100 Umsätze je Seite */
const MAX_SEITEN = 200;
/** Rechnungsnummern je Anfrage */
const JE_NUMMERNABRUF = 25;
const MAX_DATEI = 30 * 1024 * 1024;

export const einkaufKennung = (e: Pick<AmazonEinkauf, "bestellung" | "sendung" | "art">): string => `${e.bestellung}/${e.sendung}/${e.art}`;
const belegKennung = (e: AmazonEinkauf): string => `${einkaufKennung(e)}/${e.umsatz}`;

const gruppen = <T>(alle: readonly T[], kennung: (eintrag: T) => string): T[][] =>
  [...new Set(alle.map(kennung))].map((k) => alle.filter((eintrag) => kennung(eintrag) === k));

/** Die Posten eines Umsatzes je Lieferung zusammengefasst; ein Umsatz kann mehrere Lieferungen enthalten */
function ausUmsatz(u: Umsatz): AmazonEinkauf[] {
  const art = u.transactionType === "CHARGE" ? "rechnung" : "gutschrift";
  const posten = (u.transactionLineItems ?? []).filter((p) => p.orderId !== "");
  return gruppen(posten, (p) => `${p.orderId}/${p.shipmentId}`).map((gruppe) => {
    const [erster] = gruppe;
    return {
      ...{ bestellung: erster!.orderId, sendung: erster!.shipmentId, posten: erster!.orderLineItemId, art, marktplatz: u.marketplaceId },
      umsatz: art === "gutschrift" ? u.transactionId || u.invoiceNumber || u.transactionDate : "",
      rechnungsnummer: u.invoiceNumber || null,
      verkaeufer: gruppe.find((p) => p.merchantLegalName)?.merchantLegalName ?? "",
      brutto: Math.abs(summeInCent(...gruppe.map((p) => p.totalAmount?.amount ?? "0"))),
      waehrung: erster!.totalAmount?.currencyCode ?? u.amount?.currencyCode ?? "EUR",
      tag: tagAus(u.transactionDate),
    } satisfies AmazonEinkauf;
  });
}

/** Mehrere Umsätze derselben Lieferung, etwa je Zahlungsmittel, sind eine Rechnung; jede Erstattung hat ihre eigene Gutschrift */
const zusammenfassen = (einkaeufe: AmazonEinkauf[]): AmazonEinkauf[] =>
  gruppen(einkaeufe, belegKennung).map((gruppe) => ({
    ...gruppe[0]!,
    rechnungsnummer: gruppe.find((e) => e.rechnungsnummer)?.rechnungsnummer ?? null,
    brutto: gruppe.reduce((summe, e) => summe + e.brutto, 0),
  }));

export function amazonBusinessClient(zugang: AmazonBusinessZugang, optionen: AmazonBusinessOptionen = {}) {
  const { json, datei } = amazonBusinessHttp(zugang, optionen);
  const zeit = (am: Date): string => `${am.toISOString().slice(0, 19)}Z`;

  async function umsaetze(von: Date, bis: Date): Promise<Umsatz[]> {
    const alle: Umsatz[] = [];
    const seite = { token: "" };
    // let: zählt die Seiten; jede nennt die nächste
    for (let nr = 0; nr < MAX_SEITEN; nr++) {
      const frage = new URLSearchParams({ feedStartDate: zeit(von), feedEndDate: zeit(bis), ...(seite.token ? { nextPageToken: seite.token } : {}) });
      const antwort = await json(`${UMSAETZE}?${frage}`, umsaetzeSchema);
      alle.push(...antwort.transactions);
      seite.token = antwort.nextPageToken ?? "";
      if (!seite.token) break;
    }
    return alle;
  }

  return {
    /** Prüft Zugang und Rolle mit den Umsätzen des letzten Tages */
    async pruefen(jetzt: Date): Promise<void> {
      const frage = new URLSearchParams({ feedStartDate: zeit(new Date(jetzt.getTime() - 86_400_000)), feedEndDate: zeit(jetzt) });
      await json(`${UMSAETZE}?${frage}`, umsaetzeSchema);
    },
    einkaeufe: async (von: Date, bis: Date): Promise<AmazonEinkauf[]> => zusammenfassen((await umsaetze(von, bis)).flatMap(ausUmsatz)),
    /** Rechnungsnummern je Lieferung und Art (einkaufKennung), soweit Amazon sie schon nennt; bei Gutschriften womöglich mehrere */
    async rechnungsnummern(einkaeufe: readonly Pick<AmazonEinkauf, "bestellung" | "sendung" | "posten" | "art">[]): Promise<Map<string, string[]>> {
      const gefragt = einkaeufe.filter((e) => e.sendung && e.posten);
      const abrufe = Array.from({ length: Math.ceil(gefragt.length / JE_NUMMERNABRUF) }, (_, i) =>
        gefragt.slice(i * JE_NUMMERNABRUF, (i + 1) * JE_NUMMERNABRUF),
      );
      const nummern = new Map<string, string[]>();
      for (const gruppe of abrufe) {
        const orderLineItems = gruppe.map((e) => ({ orderId: e.bestellung, orderLineItemId: e.posten, shipmentId: e.sendung }));
        const { invoiceDetailsByOrderLineItems } = await json(NUMMERN, nummernSchema, { orderLineItems });
        for (const { orderLineItem: p, invoiceDetails } of invoiceDetailsByOrderLineItems)
          for (const { invoiceNumber, invoiceType } of invoiceDetails ?? [])
            if (p && invoiceNumber && invoiceNumber !== "Pending") {
              const kennung = einkaufKennung({ bestellung: p.orderId, sendung: p.shipmentId, art: invoiceType === "CREDIT_MEMO" ? "gutschrift" : "rechnung" });
              nummern.set(kennung, [...new Set([...(nummern.get(kennung) ?? []), invoiceNumber])]);
            }
      }
      return nummern;
    },
    /** Bittet Amazon um die PDFs einer Lieferung und gibt die Nummer des Reports zurück */
    async anfordern(e: Pick<AmazonEinkauf, "bestellung" | "sendung" | "posten" | "art" | "marktplatz">): Promise<string> {
      const lieferung = e.sendung && e.posten ? { orderLineItemId: e.posten, shipmentId: e.sendung } : {};
      const { reportId } = await json(`${REPORTS}/reports`, z.looseObject({ reportId: z.string().min(1) }), {
        reportType: "GET_AB_INVOICE_PDF",
        marketplaceIds: [e.marktplatz],
        reportOptions: { orderId: e.bestellung, ...lieferung, documentType: e.art === "rechnung" ? "Invoice" : "Credits" },
      });
      return reportId;
    },
    async reportStand(reportId: string): Promise<AmazonReportStand> {
      const { processingStatus, reportDocumentId } = await json(`${REPORTS}/reports/${encodeURIComponent(reportId)}`, reportSchema);
      if (processingStatus === "IN_QUEUE" || processingStatus === "IN_PROGRESS") return { stand: "laeuft" };
      return reportDocumentId ? { stand: "fertig", dokument: reportDocumentId } : { stand: "leer" };
    },
    async laden(dokument: string): Promise<AmazonRechnungsdatei[]> {
      const { url } = await json(`${REPORTS}/documents/${encodeURIComponent(dokument)}`, z.looseObject({ url: z.url() }));
      return amazonRechnungsdateien(await datei(url, MAX_DATEI));
    },
  };
}
export type AmazonBusinessClient = ReturnType<typeof amazonBusinessClient>;
