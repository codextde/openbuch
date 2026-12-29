import {
  ERTRAG_ELTERN,
  EU_COUNTRIES,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  hatEigenschaft,
  inBasisPoints,
  KATEGORIE_HILFE,
  kalenderjahr,
  LAENDER,
  landName,
  PRICE_MODES,
  TAX_RATE_TABLE,
  taxRatesOn,
  UNITS,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { BEREICHE, antwortNachAusblendung } from "../../../../lib/bereiche.ts";
import { land } from "../../../../lib/land.ts";
import { db, schema } from "../../../db/index.ts";
import { TOKEN_SCOPES, type TokenScope } from "../../mcp/index.ts";
import {
  createUnit,
  kleinunternehmerForYear,
  firmenPreisart,
  listMarkenprofile,
  listZahlungsbedingungen,
  listUnits,
  loadCompany,
  loadEinrichtung,
  versteuerungForYear,
} from "../../stammdaten/index.ts";
import { fail, notFound, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import type { ApiRoute } from "../routes.ts";
import { isoDate, requestSchemas, responseSchemas, timestamp } from "../schemas.ts";

/*
 * Kleine Listen zum Nachschlagen, damit ein Programm keine Länder, Kategorien und Sätze fest einbauen muss. Was öffentlich
 * bekannt ist (Länder, Kategorien, Steuersätze) und das Token selbst liest jedes Recht der REST-API; Angaben der Firma
 * brauchen stammdaten:lesen und nennen weder Steuernummer noch Bankverbindung.
 */

/** Rechte der REST-API ohne die Rechte des KI-Assistenten und des Adressbuchs, die keinen Endpunkt lesen */
const REST_RECHTE = TOKEN_SCOPES.filter((scope) => !scope.startsWith("haben:") && scope !== "adressbuch:lesen");
const JEDES_RECHT = { scope: "stammdaten:lesen" as TokenScope, alternativeScopes: REST_RECHTE.filter((scope) => scope !== "stammdaten:lesen") };
const JEDES_HINWEIS = "Liest jedes Token mit einem Recht der REST-API.";
/** Eigene Einheiten sieht, wer mit Positionen arbeitet; rechnungen:extern sieht fremde Rechnungen auch sonst nicht */
const POSITIONEN_RECHTE = REST_RECHTE.filter((scope) => /^(rechnungen|angebote|auftragsbestaetigungen|lieferscheine|artikel):(?!extern)/.test(scope));

const companySchema = z
  .object({
    name: z.string(),
    rechtsform: z.string(),
    strasse: z.string(),
    plz: z.string(),
    ort: z.string(),
    land: z.string(),
    ustId: z.string().describe("Leer = keine"),
    kleinunternehmer: z.boolean().describe("Umsätze im laufenden Jahr nach § 19 UStG steuerfrei"),
    versteuerung: z.enum(["soll", "ist"]).describe("soll = nach vereinbarten, ist = nach vereinnahmten Entgelten (§§ 16, 20 UStG)"),
    kontenrahmen: z.enum(["SKR03", "SKR04"]),
    priceMode: z.enum(PRICE_MODES).describe("Preisart, mit der der Editor neue Belege öffnet; Entwürfe über die API nehmen ohne priceMode immer netto"),
    areas: z.array(z.object({ id: z.string(), active: z.boolean() })).describe("Bereiche von OpenBuch; active = im Menü gezeigt"),
  })
  .register(responseSchemas, { id: "Company" });

const tokenSchema = z
  .object({
    id: z.uuid().describe("Kennung des Tokens, auch in den Ereignissen token.laeuft_ab und token.widerrufen"),
    name: z.string(),
    scopes: z.array(z.string()),
    source: z.string().nullable().describe("Externe Quelle, für die Festschreiben, Mahnen und Stornieren gelten; * = alle, null = keins dieser Rechte"),
    unpaid: z.boolean().describe("Darf auch unbezahlte Entwürfe festschreiben"),
    expiresAt: timestamp,
  })
  .register(responseSchemas, { id: "TokenInfo" });

const countrySchema = z.object({
  code: z.string().describe("ISO 3166-1, zwei Buchstaben"),
  name: z.string(),
  nameEn: z.string(),
  region: z.enum(["inland", "eu", "drittland"]).describe("Für die Umsatzsteuer; Sondergebiete wie die Kanaren stehen am Kontakt"),
});
z.object({ data: z.array(countrySchema) }).register(responseSchemas, { id: "CountryList" });

const categorySchema = z.object({
  key: z.string().describe("Wert für category"),
  label: z.string(),
  kind: z.enum(["ausgabe", "einnahme"]),
  account: z.string().describe("Konto im Kontenrahmen der Firma; beim Anlagegut hängt es an der Anlagenart"),
  description: z.string().describe("Was dazugehört; leer bei Einnahmen"),
  recurring: z.boolean().describe("Auch für Dauerbelege"),
});
z.object({ data: z.array(categorySchema) }).register(responseSchemas, { id: "CategoryList" });

const rateSchema = z.object({
  rate: inBasisPoints(z.number().int()).describe("Basispunkte: 1900 = 19 %"),
  kind: z.enum(["standard", "reduced", "zero"]),
  validFrom: isoDate.nullable(),
  validTo: isoDate.nullable(),
  law: z.string().describe("Rechtsgrundlage"),
});
z.object({ data: z.array(rateSchema) }).register(responseSchemas, { id: "TaxRateList" });
const rateQuery = z.object({ date: isoDate.optional().describe("Nur die Sätze, die an diesem Tag der Leistung galten (§ 27 Abs. 1 UStG)") }).strict();

const unitSchema = z
  .object({ label: z.string().describe("Wert für unit"), code: z.string().describe("Code nach UN/ECE Rec. 20/21"), custom: z.boolean(), archived: z.boolean() })
  .register(responseSchemas, { id: "Unit" });
z.object({ data: z.array(unitSchema) }).register(responseSchemas, { id: "UnitList" });
const unitInput = z
  .strictObject({
    label: z.string().trim().min(1).max(30),
    code: z.string().trim().max(3).default("C62").describe("UN/ECE-Code für die E-Rechnung; C62 = Stück"),
  })
  .register(requestSchemas, { id: "UnitCreate" });

const termSchema = z.object({
  id: z
    .uuid()
    .nullable()
    .describe("Für paymentTermId an Rechnungen, Angeboten, Vorlagen und Kontakten; null = Zahlungsziel und Skonto aus den Firmendaten ohne Namen"),
  name: z.string(),
  paymentTermDays: z.number().int(),
  skonto: z.array(z.object({ days: z.number().int(), percent: inBasisPoints(z.number().int()) })),
  textDe: z.string().describe("Eigener Satz auf dem Beleg mit Platzhaltern; leer = der übliche"),
  textEn: z.string().describe("Eigener Satz auf Englisch; leer = der übliche"),
  default: z.boolean().describe("Gilt für Kunden ohne eigene Angaben"),
});
z.object({ data: z.array(termSchema) }).register(responseSchemas, { id: "PaymentTermList" });

const brandSchema = z.object({
  id: z.uuid().describe("Wert für letterheadProfileId"),
  name: z.string(),
  brand: z.string().describe("Name im Briefkopf; leer = Firmenname"),
  default: z.boolean(),
});
z.object({ data: z.array(brandSchema) }).register(responseSchemas, { id: "LetterheadProfileList" });

async function company(request: ApiRequest): Promise<ApiResult> {
  const jahr = kalenderjahr(request.today);
  const [firma, einrichtung, kleinunternehmer, versteuerung] = await Promise.all([
    loadCompany(),
    loadEinrichtung(),
    kleinunternehmerForYear(jahr),
    versteuerungForYear(jahr),
  ]);
  const ausgeblendet = einrichtung?.ausgeblendeteBereiche ?? [];
  return ok({
    name: firma.name,
    rechtsform: firma.rechtsform,
    strasse: firma.strasse,
    plz: firma.plz,
    ort: firma.ort,
    land: land.inland,
    ustId: firma.ustId,
    kleinunternehmer,
    versteuerung,
    kontenrahmen: firma.kontenrahmen,
    priceMode: await firmenPreisart(),
    areas: BEREICHE.map(({ id }) => ({ id, active: antwortNachAusblendung(id, ausgeblendet) !== false })),
  } satisfies z.output<typeof companySchema>);
}

async function token(request: ApiRequest): Promise<ApiResult> {
  const t = schema.mcpTokens;
  const [row] = await db.select({ id: t.id, name: t.name, expiresAt: t.expiresAt }).from(t).where(eq(t.id, request.tokenId));
  if (!row) return notFound("Token nicht gefunden.");
  return ok({
    id: row.id,
    name: row.name,
    scopes: [...request.scopes],
    source: request.finalizeSource,
    unpaid: request.finalizeUnpaid,
    expiresAt: row.expiresAt.toISOString(),
  } satisfies z.output<typeof tokenSchema>);
}

const region = (code: string) => (code === land.inland ? "inland" : EU_COUNTRIES.has(code) ? "eu" : "drittland");

const countries = async (): Promise<ApiResult> =>
  ok({
    data: LAENDER.map((code) => ({ code, name: landName(code), nameEn: landName(code, "en"), region: region(code) }) satisfies z.output<typeof countrySchema>),
  });

async function categories(): Promise<ApiResult> {
  const { kontenrahmen } = await loadCompany();
  const ausgaben = EXPENSE_CATEGORY_KEYS.map((key) => ({
    key,
    label: EXPENSE_CATEGORIES[key].label,
    kind: "ausgabe" as const,
    account: EXPENSE_CATEGORIES[key][kontenrahmen],
    description: KATEGORIE_HILFE[key].was,
    recurring: hatEigenschaft(key, "dauerbeleg"),
  }));
  const einnahmen = Object.entries(ERTRAG_ELTERN).map(([key, konto]) => ({
    key,
    label: konto.label,
    kind: "einnahme" as const,
    account: konto[kontenrahmen],
    description: "",
    recurring: false,
  }));
  return ok({ data: [...ausgaben, ...einnahmen] satisfies z.output<typeof categorySchema>[] });
}

async function taxRates(request: ApiRequest): Promise<ApiResult> {
  const query = validate(rateQuery, request.query);
  if ("failure" in query) return query.failure;
  const rates = query.data.date ? taxRatesOn(query.data.date) : TAX_RATE_TABLE;
  return ok({ data: rates.map(({ rate, kind, from, to, source }) => ({ rate, kind, validFrom: from, validTo: to, law: source })) });
}

async function units(): Promise<ApiResult> {
  const eigene = (await listUnits()).map(({ label, code, archivedAt }) => ({ label, code, custom: true, archived: archivedAt !== null }));
  return ok({ data: [...Object.entries(UNITS).map(([label, code]) => ({ label, code, custom: false, archived: false })), ...eigene] });
}

async function addUnit(request: ApiRequest): Promise<ApiResult> {
  const input = validate(unitInput, request.body);
  if ("failure" in input) return input.failure;
  const vorhanden = (await listUnits()).find((unit) => unit.label === input.data.label);
  if (vorhanden) return fail("conflict", `Die Einheit „${vorhanden.label}“ gibt es schon.`, { existingId: vorhanden.id });
  const { label, code } = await createUnit(request.actor, input.data);
  return ok({ label, code, custom: true, archived: false } satisfies z.output<typeof unitSchema>, 201);
}

async function paymentTerms(): Promise<ApiResult> {
  const [{ paymentTermDays, skonto }, terms] = await Promise.all([loadCompany(), listZahlungsbedingungen()]);
  const stufen = (liste: typeof skonto) => liste.map(({ days, percent }) => ({ days, percent }));
  const benannt = terms.map((term) => ({
    id: term.id,
    name: term.name,
    paymentTermDays: term.paymentTermDays,
    skonto: stufen(term.skonto),
    textDe: term.textDe,
    textEn: term.textEn,
    default: term.isDefault,
  }));
  // Trägt keine Bedingung den Standard, gelten für neue Belege die Firmendaten; sie stehen dann als Eintrag ohne id vorn
  const ohneNamen = { id: null, name: "Standard aus den Firmendaten", paymentTermDays, skonto: stufen(skonto), textDe: "", textEn: "", default: true };
  return ok({ data: benannt.some((term) => term.default) ? benannt : [ohneNamen, ...benannt] });
}

async function brands(): Promise<ApiResult> {
  return ok({ data: (await listMarkenprofile()).map(({ id, name, brand, isDefault }) => ({ id, name, brand, default: isDefault })) });
}

const tag = "Stammdaten" as const;
const liste = (path: string, summary: string, schemaName: string, handler: ApiRoute["handler"], rest: Partial<ApiRoute> = {}): ApiRoute => ({
  method: "GET",
  path,
  tag,
  summary,
  responses: { 200: { schema: schemaName, description: summary } },
  handler,
  ...JEDES_RECHT,
  ...rest,
});
const NUR_STAMMDATEN = { scope: "stammdaten:lesen" as const, alternativeScopes: undefined };

export const STAMMDATEN_ROUTES: ApiRoute[] = [
  liste("/firma", "Firma und Steuerstatus", "Company", company, {
    ...NUR_STAMMDATEN,
    description: "Name, Anschrift, Umsatzsteuerstatus, Kontenrahmen und die Bereiche, die gezeigt werden. Ohne Steuernummer, Bankverbindungen und Zugänge.",
  }),
  liste("/token", "Das eigene Token", "TokenInfo", token, { description: `Name, Rechte und Ablauf des Tokens, mit dem du anfragst. ${JEDES_HINWEIS}` }),
  liste("/laender", "Länder", "CountryList", countries, {
    description: `Alle Länder, die ein Kontakt haben kann, mit Zuordnung für die Umsatzsteuer. ${JEDES_HINWEIS}`,
  }),
  liste("/kategorien", "Kategorien für Belege und Einnahmen", "CategoryList", categories, { description: JEDES_HINWEIS }),
  liste("/steuersaetze", "Umsatzsteuersätze mit Gültigkeit", "TaxRateList", taxRates, { query: rateQuery, description: JEDES_HINWEIS }),
  liste("/einheiten", "Einheiten für Positionen", "UnitList", units, {
    alternativeScopes: POSITIONEN_RECHTE,
    description: "Eingebaute und eigene Einheiten. Reicht auch ein Recht für Artikel, Angebote, Auftragsbestätigungen, Lieferscheine oder Rechnungen.",
  }),
  {
    method: "POST",
    path: "/einheiten",
    scope: "stammdaten:schreiben",
    tag,
    summary: "Eigene Einheit anlegen",
    requestBody: "UnitCreate",
    responses: { 201: { schema: "Unit", description: "Angelegt" } },
    errors: { 409: "Diese Einheit gibt es schon; existingId nennt sie", 422: "Name schon eingebaut oder unbekannter Code" },
    handler: addUnit,
  },
  liste("/zahlungsbedingungen", "Zahlungsziele und Skonto", "PaymentTermList", paymentTerms, NUR_STAMMDATEN),
  liste("/markenprofile", "Markenprofile", "LetterheadProfileList", brands, {
    ...NUR_STAMMDATEN,
    description: "Briefköpfe für mehrere Marken. Die id nehmen Rechnungs- und Angebotsentwürfe als letterheadProfileId.",
  }),
];
