import { invoiceKindTitle, type Texts } from "./i18n.ts";
import type { MetaZeile } from "./format.ts";
import type { InvoiceDocument } from "./types.ts";

/* Kopf eines Belegs mit eigenem Titel und eigener Bezeichnung für das Datum der Leistung; im XML ändert beides nichts */

export interface Belegkopf {
  /** Eigener Titel, etwa „Kostenvoranschlag“; fehlt = der übliche der Belegart */
  title?: string;
  /** „lieferung“: Lieferdatum statt Leistungsdatum; „rechnungsdatum“: der Hinweis, dass beide Tage gleich sind */
  dateKind?: "lieferung" | "rechnungsdatum";
}

const TEXTE = {
  de: { lieferzeitraum: "Lieferzeitraum", wieRechnung: "entspricht dem Rechnungsdatum" },
  en: { lieferzeitraum: "Delivery period", wieRechnung: "same as invoice date" },
} as const;

type Leistung = Belegkopf & Pick<InvoiceDocument, "serviceFrom" | "serviceTo" | "language">;

/** Zeile mit dem Tag oder Zeitraum der Leistung; null ohne Angabe */
export function leistungsZeile(doc: Leistung, t: Texts): MetaZeile | null {
  const { serviceFrom, serviceTo, dateKind } = doc;
  const lieferung = dateKind === "lieferung";
  if (serviceFrom && serviceTo && serviceFrom !== serviceTo) {
    return { label: lieferung ? TEXTE[doc.language ?? "de"].lieferzeitraum : t.servicePeriod, value: t.period(serviceFrom, serviceTo) };
  }
  const tag = serviceFrom ?? serviceTo;
  return tag ? { label: lieferung ? t.deliveryDate : t.serviceDate, value: t.date(tag) } : null;
}

/**
 * Dieselbe Zeile auf einer Rechnung, wo der Zeitpunkt Pflicht ist (§ 14 Abs. 4 Nr. 6 UStG): Ohne eigenes Datum gilt das
 * Rechnungsdatum, wie im XML; ausgeschrieben oder als Hinweis, damit es auf dem Blatt steht.
 */
export function rechnungsleistung(doc: Leistung & Pick<InvoiceDocument, "issueDate">, t: Texts): MetaZeile {
  const zeile = leistungsZeile(doc, t);
  if (zeile) return zeile;
  return doc.dateKind === "rechnungsdatum"
    ? { label: t.serviceDate, value: TEXTE[doc.language ?? "de"].wieRechnung }
    : leistungsZeile({ ...doc, serviceFrom: doc.issueDate }, t)!;
}

/** Titel und, wo man ihm die Rechnung nicht ansieht, die Belegart darunter */
export function rechnungstitel(doc: Belegkopf & Parameters<typeof invoiceKindTitle>[1], t: Texts): { title: string; art: string | null } {
  const art = invoiceKindTitle(t, doc);
  if (!doc.title) return { title: art, art: null };
  return { title: doc.title, art: /rechnung|invoice/i.test(doc.title) ? null : art };
}

/** Auf Auftragsbestätigung und Lieferschein steht unter einem eigenen Titel immer, was es ist: Der Kunde soll sie nicht für eine Rechnung halten */
export const belegartUnterTitel = (title: string | undefined, art: string): string | null =>
  title && !title.toLowerCase().includes(art.toLowerCase()) ? art : null;
