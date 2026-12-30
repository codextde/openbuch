import { EU_STEUERSAETZE, EU_ZIELLAENDER, inBasisPoints, landName, OSS_BEGINN, steuerland, TAX_RATE_TABLE, taxRatesOn } from "@haben/core";
import { z } from "zod";
import { land } from "../../../../lib/land.ts";
import { fail, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import { isoDate, responseSchemas } from "../schemas.ts";

/*
 * Umsatzsteuersätze zum Nachschlagen: die deutschen und mit country die eines anderen EU-Landes, für Rechnungen an
 * Privatkunden mit der Steuer des Ziellands (One-Stop-Shop, taxTreatment oss_ware, oss_digital und oss_dienst).
 */

const rateSchema = z.object({
  rate: inBasisPoints(z.number().int()).describe("Basispunkte: 1900 = 19 %"),
  kind: z.enum(["standard", "reduced", "zero"]),
  country: z.string().describe("Land, dessen Umsatzsteuer es ist, ISO 3166-1"),
  area: z.string().nullable().describe("Gilt nur in diesem Teil des Landes; null = überall"),
  validFrom: isoDate.nullable(),
  validTo: isoDate.nullable(),
  law: z.string().nullable().describe("Rechtsgrundlage; null = Satz eines anderen Landes"),
});
z.object({ data: z.array(rateSchema) }).register(responseSchemas, { id: "TaxRateList" });
type Satz = z.output<typeof rateSchema>;

export const rateQuery = z.strictObject({
  date: isoDate.optional().describe("Nur die Sätze, die an diesem Tag der Leistung galten (§ 27 Abs. 1 UStG)"),
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe("Sätze eines anderen EU-Landes für den One-Stop-Shop, etwa FR; ohne Angabe die deutschen"),
});

const deutsche = (date?: string): Satz[] =>
  (date ? taxRatesOn(date) : TAX_RATE_TABLE).map(({ rate, kind, from, to, source }) => ({
    rate,
    kind,
    country: land.inland,
    area: null,
    validFrom: from,
    validTo: to,
    law: source,
  }));

export async function taxRates(request: ApiRequest): Promise<ApiResult> {
  const query = validate(rateQuery, request.query);
  if ("failure" in query) return query.failure;
  const { date } = query.data;
  const code = steuerland(query.data.country?.toUpperCase() ?? land.inland);
  if (code === land.inland) return ok({ data: deutsche(date) });
  if (!EU_ZIELLAENDER.includes(code)) {
    const message = `${landName(code)} gehört nicht zum One-Stop-Shop; Sätze gibt es für die anderen EU-Länder ab ${OSS_BEGINN}.`;
    return fail("validation_failed", message, { issues: [{ path: "country", message }] });
  }
  const saetze = EU_STEUERSAETZE.filter((s) => s.land === code && (!date || (s.von <= date && (s.bis === null || date <= s.bis))));
  return ok({
    data: saetze.map(
      ({ satz, art, gebiet, von, bis }): Satz => ({ rate: satz, kind: art, country: code, area: gebiet ?? null, validFrom: von, validTo: bis, law: null }),
    ),
  });
}
