import { artikelstandVon } from "../../../../openbuch/positionen/artikelstand.ts";
import { inBasisPoints, inCents, sortSkonto } from "@haben/core";
import { inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../../../db/index.ts";
import { artikelspalten } from "../../../db/openbuch/artikel.ts";
import { type Angebotsangaben, angebotsangabenSchema, type Rechnungsangaben, rechnungsangabenSchema, type Vorlagenangaben } from "../../rechnungen/index.ts";
import { belegbedingung, listZahlungsbedingungen } from "../../stammdaten/index.ts";
import { fail, type ApiResult } from "../http.ts";

/*
 * Angaben aus dem Rechnungseditor, die neben den versiegelten Tabellen stehen (rechnungen/belegangaben.ts): Zahlungsbedingung mit
 * Namen, eigener Titel, Bezeichnung des Datums, QR-Codes; dazu der Artikel an der Position. Ein fehlendes Feld heißt beim
 * Anlegen „Vorgabe des Kunden“ und beim Ändern „bleibt“.
 */

export const paymentTermId = z
  .uuid()
  .nullable()
  .describe(
    "Zahlungsbedingung aus /zahlungsbedingungen: setzt Zahlungsziel und Skonto und druckt ihren Satz; nicht zusammen mit paymentTermDays oder skonto. Vorgabe die des Kunden, sonst die Standardbedingung; null = keine",
  );
const giroCode = z.boolean().describe("GiroCode zum Bezahlen auf der Rechnung, wenn sie eine Überweisung in Euro erwartet; Vorgabe des Kunden");
const paymentLink = z.boolean().describe("QR-Code mit dem Zahlungslink auf der Rechnung, wenn ein Zahlungsdienst eingerichtet ist; Vorgabe des Kunden");
const dateKind = rechnungsangabenSchema.shape.dateKind
  .unwrap()
  .describe("Wie das Datum der Leistung heißt: lieferung = Lieferdatum, rechnungsdatum = entspricht dem Rechnungsdatum; null = Leistungsdatum oder -zeitraum");
const titel = "Eigener Titel statt des üblichen, höchstens 60 Zeichen; einen, der eine andere Belegart nennt, lehnt OpenBuch ab. null oder leer = der übliche";

export const angebotsangabenEingabe = { paymentTermId, title: angebotsangabenSchema.shape.title.unwrap().describe(titel), dateKind };
export const vorlagenangabenEingabe = { paymentTermId, title: rechnungsangabenSchema.shape.title.unwrap().describe(titel), giroCode, paymentLink };

const satz = "Satz in Hundertstel Prozent (500 = 5 %) der Rechnungssumme samt Umsatzsteuer";
const retention = z
  .strictObject({
    percent: inBasisPoints(z.int().min(1).max(10_000)).optional().describe(satz),
    amount: inCents(z.int().min(1).max(100_000_000_00)).optional().describe("Fester Betrag in Cent statt eines Satzes"),
    dueDate: z.iso.date().describe("Tag, an dem der Einbehalt fällig wird, etwa das Ende der Gewährleistung"),
  })
  .refine(({ percent, amount }) => (percent === undefined) !== (amount === undefined), "Nenne entweder percent oder amount.")
  .nullable()
  .describe("Sicherheitseinbehalt: Dieser Teil der Rechnung wird erst an dueDate fällig; null = keiner. Nicht an Abschlagsrechnungen");
const exemptionCertificate = z
  .boolean()
  .describe("Freistellungsbescheinigung nach § 48b EStG auf der Rechnung nennen und beim Festschreiben anhängen; sie liegt in den Einstellungen der Firma");
export const rechnungsangabenEingabe = { ...vorlagenangabenEingabe, dateKind, retention, exemptionCertificate };

const paymentTerm = z
  .object({ id: z.uuid().nullable().describe("null = nur für diesen Beleg eingegeben"), name: z.string() })
  .nullable()
  .describe("Übernommene Zahlungsbedingung; null = keine, dann gelten nur Zahlungsziel und Skonto");
export const angebotsangabenAusgabe = { paymentTerm, title: z.string().nullable().describe("Eigener Titel; null = der übliche"), dateKind };
export const vorlagenangabenAusgabe = { paymentTerm, title: angebotsangabenAusgabe.title, giroCode: z.boolean(), paymentLink: z.boolean() };
export const rechnungsangabenAusgabe = {
  ...vorlagenangabenAusgabe,
  dateKind,
  retention: z
    .object({
      percent: inBasisPoints(z.int()).nullable().describe(`${satz}; null = fester Betrag`),
      amount: inCents(z.int()),
      dueDate: z.iso.date().describe("Vereinbarter Tag; gibst du den Einbehalt früher frei, steht der neue an installments"),
    })
    .nullable()
    .describe("Sicherheitseinbehalt; null = keiner"),
  exemptionCertificate: z.boolean().describe("Ob die Rechnung die Freistellungsbescheinigung nach § 48b EStG nennt"),
  reason: z.string().nullable().describe("Storno und Korrektur: der Grund; null = keiner genannt"),
  reasonPrinted: z.boolean().describe("Ob der Grund auf dem Beleg steht"),
  concerns: z
    .array(z.object({ number: z.string(), issueDate: z.iso.date() }))
    .describe("Freie Korrektur: Nummer und Datum der Rechnungen, die sie betrifft und die nicht in OpenBuch stehen; sonst leer"),
};

export const angebotsangabenOut = ({ paymentTerm: bedingung, title, dateKind: art }: Angebotsangaben) => ({
  paymentTerm: bedingung && { id: bedingung.id, name: bedingung.name },
  title,
  dateKind: art,
});
export const vorlagenangabenOut = ({ paymentTerm: bedingung, title, noGiroCode, noPaymentLink }: Vorlagenangaben) => ({
  paymentTerm: bedingung && { id: bedingung.id, name: bedingung.name },
  title,
  giroCode: !noGiroCode,
  paymentLink: !noPaymentLink,
});
export const rechnungsangabenOut = (angaben: Rechnungsangaben) => {
  const { dateKind: art, retentionPercent: percent, retentionAmount: amount, retentionDue: dueDate, exemptionNote, reason, reasonPrinted, concerns } = angaben;
  return {
    ...vorlagenangabenOut(angaben),
    dateKind: art,
    retention: amount !== null && dueDate ? { percent, amount, dueDate } : null,
    exemptionCertificate: exemptionNote,
    reason,
    reasonPrinted,
    concerns: concerns ?? [],
  };
};

interface Genannt {
  paymentTermId?: string | null | undefined;
  paymentTermDays?: unknown;
  skonto?: unknown;
  title?: string | null | undefined;
  dateKind?: Rechnungsangaben["dateKind"] | undefined;
  giroCode?: boolean | undefined;
  paymentLink?: boolean | undefined;
  retention?: z.output<typeof retention> | undefined;
  exemptionCertificate?: boolean | undefined;
}

const abgelehnt = (path: string, message: string) => ({ failure: fail("unprocessable", message, { issues: [{ path, message }] }) });

/** Die genannte Zahlungsbedingung mit dem Zahlungsziel und Skonto, die mit ihr gelten; ohne Angabe undefined */
export async function genannteBedingung(genannt: Genannt) {
  if (genannt.paymentTermId === undefined) return { bedingung: undefined, zahlung: {} };
  if (genannt.paymentTermId === null) return { bedingung: null, zahlung: {} };
  if (genannt.paymentTermDays !== undefined || genannt.skonto !== undefined)
    return abgelehnt(
      "paymentTermId",
      "Zahlungsziel und Skonto kommen aus der Zahlungsbedingung. Nenne entweder paymentTermId oder paymentTermDays und skonto.",
    );
  const id = genannt.paymentTermId.toLowerCase();
  const term = (await listZahlungsbedingungen()).find((eine) => eine.id === id);
  if (!term) return abgelehnt("paymentTermId", "Diese Zahlungsbedingung gibt es nicht oder sie ist archiviert.");
  return { bedingung: belegbedingung(term), zahlung: { paymentTermDays: term.paymentTermDays, skonto: sortSkonto(term.skonto) } };
}

/** Angaben des Aufrufs für den Entwurf: `extras` nur mit den genannten Feldern, `zahlung` aus der Zahlungsbedingung */
export async function angabenAus(genannt: Genannt): Promise<{ failure: ApiResult } | { extras: Partial<Rechnungsangaben>; zahlung: object }> {
  const gewaehlt = await genannteBedingung(genannt);
  if ("failure" in gewaehlt) return gewaehlt;
  const { title, dateKind: art, giroCode: code, paymentLink: link, retention: einbehalt, exemptionCertificate: bescheinigung } = genannt;
  return {
    zahlung: gewaehlt.zahlung,
    extras: {
      ...(gewaehlt.bedingung === undefined ? {} : { paymentTerm: gewaehlt.bedingung }),
      ...(title === undefined ? {} : { title: title || null }),
      ...(art === undefined ? {} : { dateKind: art }),
      ...(code === undefined ? {} : { noGiroCode: !code }),
      ...(link === undefined ? {} : { noPaymentLink: !link }),
      ...(einbehalt === undefined
        ? {}
        : { retentionPercent: einbehalt?.percent ?? null, retentionAmount: einbehalt?.amount ?? null, retentionDue: einbehalt?.dueDate ?? null }),
      ...(bescheinigung === undefined ? {} : { exemptionNote: bescheinigung }),
    },
  };
}

/** An taxTreatment der Belege: Verkauf an Privatkunden in anderen EU-Ländern */
export const UNIT_PRICE_EXACT =
  "Einzelpreis mit mehr als zwei Nachkommastellen in Zehntausendsteln (0,0185 € = 185); unitPrice ist dann derselbe Preis auf Cent gerundet (2). null = unitPrice ist genau";

export const OSS_HINWEIS =
  "Mit Steuer des Ziellands (One-Stop-Shop): oss_ware für Ware, oss_digital für Digitales, oss_dienst für andere Leistungen an Privatkunden in einem anderen EU-Land; taxDetails.foreignPlace.country nennt das Land, taxRate einen seiner Sätze (GET /steuersaetze?country=FR)";

export const articleId = z
  .uuid()
  .nullable()
  .describe(
    "Artikel aus /artikel, zu dem die Position gehört; seine GTIN steht in der E-Rechnung (BT-157). Texte und Preis nennst du weiter selbst; null = keiner",
  );
export const skontoStufen = z.array(z.object({ days: z.number().int(), percent: inBasisPoints(z.number().int()) }));

/** Merkt an jeder Position mit articleId den heutigen Stand des Artikels wie der Editor; ein unbekannter Artikel ist 422 am Feld */
export async function mitArtikelstand<T extends { articleId?: string | null | undefined }>(
  lines: readonly T[],
  language: "de" | "en",
): Promise<{ failure: ApiResult } | { lines: T[] }> {
  const ids = [...new Set(lines.flatMap((line) => line.articleId?.toLowerCase() ?? []))];
  if (ids.length === 0) return { lines: [...lines] };
  const rows = await db.select(artikelspalten).from(schema.articles).where(inArray(schema.articles.id, ids));
  const artikel = new Map(rows.map((row) => [row.id, row]));
  const fehlt = lines.findIndex((line) => line.articleId && !artikel.has(line.articleId.toLowerCase()));
  if (fehlt >= 0) return abgelehnt(`lines.${fehlt}.articleId`, `Position ${fehlt + 1}: Diesen Artikel gibt es nicht.`);
  return {
    lines: lines.map((line) => {
      const zeile = line.articleId ? artikel.get(line.articleId.toLowerCase()) : undefined;
      return zeile ? { ...line, articleId: zeile.id, articleState: artikelstandVon(zeile, language) } : line;
    }),
  };
}
