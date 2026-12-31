import { companyFilename } from "@haben/dokumente";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { generatedPdf } from "../../../erzeugtes-pdf.ts";

/** Gespeichertes PDF einer Auftragsbestätigung; der eigene Titel steht auch im Dateinamen */
export async function loadOrderConfirmationPdf(id: string) {
  const table = schema.orderConfirmations;
  const [row] = await db
    .select({
      pdf: table.pdf,
      sha256: table.pdfSha256,
      number: table.number,
      language: sql<string>`${table.document} ->> 'language'`,
      title: sql<string | null>`${table.document} ->> 'title'`,
      company: sql<string | null>`${table.document} #>> '{seller,name}'`,
    })
    .from(table)
    .where(eq(table.id, id));
  const pdf = row && (await generatedPdf(row.pdf, row.sha256));
  if (!pdf) return null;
  return {
    pdf,
    filename: companyFilename(`${row.title || (row.language === "en" ? "Order-confirmation" : "Auftragsbestaetigung")}-${row.number}`, row.company, "pdf"),
  };
}
