import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../../db/index.ts";
import { hasScope } from "../../mcp/index.ts";
import { fail, notFound, ok, validate, type ApiRequest, type ApiResult } from "../http.ts";
import type { ApiRoute } from "../routes.ts";
import { page, pageQuery, responseSchemas, timestamp } from "../schemas.ts";

/*
 * Was OpenBuch an ELSTER übermittelt hat: Art, Zeitraum, Zeitpunkt und Transferticket, ohne Beträge, Namen und Inhalte.
 * Was zum Lohn gehört, liest nur ein Token mit lohn:lesen. Gesendet wird über die API nichts, das bleibt ein Klick in OpenBuch.
 */

const FORMULARE = {
  ustva: "Umsatzsteuer-Voranmeldung",
  dauerfrist: "Dauerfristverlängerung",
  zm: "Zusammenfassende Meldung",
  lsta: "Lohnsteuer-Anmeldung",
  lstb: "Lohnsteuerbescheinigung",
  kapest: "Kapitalertragsteuer-Anmeldung",
  ust: "Umsatzsteuererklärung",
  euer: "Anlage EÜR",
  est: "Einkommensteuererklärung",
  kst: "Körperschaftsteuererklärung",
  gewst: "Gewerbesteuererklärung",
  ebilanz: "E-Bilanz",
  nachricht: "Nachricht ans Finanzamt",
  vorauszahlung: "Antrag zu Vorauszahlungen",
  bankverbindung: "Neue Bankverbindung",
} as const;
type Formular = keyof typeof FORMULARE;
const FORMULAR_IDS = Object.keys(FORMULARE) as [Formular, ...Formular[]];
const LOHN: readonly Formular[] = ["lsta", "lstb"];
const siehtLohn = ({ scopes }: ApiRequest) => hasScope(scopes, "lohn:lesen");
/** Ohne das Recht gibt es die Übermittlungen zum Lohn für das Token nicht, auch nicht in der Anzahl */
const sichtbar = (request: ApiRequest) => (siehtLohn(request) ? sql`true` : sql`form not in ('lsta', 'lstb')`);

const submissionSchema = z
  .object({
    id: z.uuid(),
    form: z.enum(FORMULAR_IDS).describe(FORMULAR_IDS.map((id) => `${id} = ${FORMULARE[id]}`).join(", ")),
    name: z.string().describe("Bezeichnung der Abgabe"),
    period: z.string().nullable().describe("Zeitraum: 2026-09 (Monat), 2026-Q3 (Vierteljahr) oder 2026 (Jahr); null ohne Zeitraum, etwa bei einer Nachricht"),
    corrected: z.boolean().describe("Berichtigte Abgabe"),
    transferTicket: z.string().nullable().describe("Transferticket von ELSTER"),
    sentAt: timestamp,
  })
  .register(responseSchemas, { id: "ElsterSubmission" });

page(submissionSchema).register(responseSchemas, { id: "ElsterSubmissionList" });

const querySchema = z.strictObject({ form: z.enum(FORMULAR_IDS).optional(), ...pageQuery });

type Zeile = { id: string; form: Formular; jahr: number | null; monat: number | null; berichtigt: boolean; ticket: string | null; gesendet: string };

/** Monat, Vierteljahr (41 bis 44) oder Jahr nach dem ELSTER-Feld Zeitraum; 19 und 45 stehen fürs Jahr */
function zeitraum(jahr: number | null, monat: number | null): string | null {
  if (jahr === null) return null;
  if (monat !== null && monat <= 12) return `${jahr}-${String(monat).padStart(2, "0")}`;
  return monat !== null && monat >= 41 && monat <= 44 ? `${jahr}-Q${monat - 40}` : String(jahr);
}

const alle = sql`(
  select s.id, 'ustva' as form, r.year::int as jahr, r.month::int as monat, r.berichtigt, s.transfer_ticket as ticket, s.created_at as gesendet
    from vat_return_submissions s join vat_returns r on r.id = s.vat_return_id where s.kind = 'send' and s.ok
  union all select id, 'dauerfrist', year, null, berichtigt, transfer_ticket, created_at from vat_extension_submissions where kind = 'send' and ok
  union all select id, 'zm', year, month, berichtigt, transfer_ticket, created_at from zm_submissions where kind = 'send' and ok
  union all select id, 'lsta', year, zeitraum, berichtigt, transfer_ticket, created_at from lsta_submissions where kind = 'send' and ok
  union all select id, 'lstb', year, null, art <> 'neu', transfer_ticket, created_at from lstb_submissions where kind = 'send' and ok
  union all select id, 'kapest', null, null, false, transfer_ticket, created_at from kapest_submissions where kind = 'send' and ok
  union all select id, form, year, null, corrects_id is not null, transfer_ticket, created_at from annual_submissions where kind = 'send' and ok
  union all select id, topic, null, null, false, transfer_ticket, created_at from elster_messages where kind = 'send' and ok
) u`;

const aus = (zeile: Zeile): z.output<typeof submissionSchema> => ({
  id: zeile.id,
  form: zeile.form,
  name: FORMULARE[zeile.form],
  period: zeitraum(zeile.jahr, zeile.monat),
  corrected: zeile.berichtigt,
  transferTicket: zeile.ticket,
  sentAt: new Date(zeile.gesendet).toISOString(),
});

async function listSubmissions(request: ApiRequest): Promise<ApiResult> {
  const query = validate(querySchema, request.query);
  if ("failure" in query) return query.failure;
  const { form, limit, offset } = query.data;
  if (form && LOHN.includes(form) && !siehtLohn(request)) return fail("forbidden", `Für „${form}“ braucht das Token das Recht „lohn:lesen“.`);
  const filter = sql`where ${sichtbar(request)} ${form ? sql`and form = ${form}` : sql``}`;
  const [zeilen, anzahl] = await Promise.all([
    db.execute<Zeile>(sql`select * from ${alle} ${filter} order by gesendet desc, id limit ${limit} offset ${offset}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from ${alle} ${filter}`),
  ]);
  return ok({ data: zeilen.map(aus), total: anzahl[0]!.n, limit, offset });
}

async function getSubmission(request: ApiRequest): Promise<ApiResult> {
  const [zeile] = await db.execute<Zeile>(sql`select * from ${alle} where id = ${request.params.id!} and ${sichtbar(request)}`);
  return zeile ? ok(aus(zeile)) : notFound("Übermittlung nicht gefunden.");
}

export const ELSTER_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/elster",
    scope: "elster:lesen",
    tag: "Stammdaten",
    summary: "Übermittlungen an ELSTER auflisten",
    description:
      "Neueste zuerst. Nur was ELSTER angenommen hat; Prüfungen und Testübermittlungen nicht. Lohnsteuer-Anmeldungen und -bescheinigungen nur mit lohn:lesen.",
    query: querySchema,
    responses: { 200: { schema: "ElsterSubmissionList", description: "Die Übermittlungen" } },
    handler: listSubmissions,
  },
  {
    method: "GET",
    path: "/elster/{id}",
    scope: "elster:lesen",
    tag: "Stammdaten",
    summary: "Übermittlung an ELSTER lesen",
    responses: { 200: { schema: "ElsterSubmission", description: "Die Übermittlung" } },
    handler: getSubmission,
  },
];
