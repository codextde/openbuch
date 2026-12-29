import {
  addDays,
  type CustomerType,
  daysOverdue,
  DEFAULT_INTEREST_MARKUP,
  dunningAmounts,
  DUNNING_LEVELS,
  type DunningAmounts,
  type DunningLevel,
  datumDeutsch,
  geltenderMahnplan,
  type GeltenderMahnplan,
  imMahnlauf,
  letzterTagVorVerzug,
  mahnKundenart,
  type Mahnschritt,
  stufeFaellig,
} from "@haben/core";
import { and, desc, eq, exists, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { heutigerKontakt } from "../../../db/openbuch/kontakte.ts";
import { type Company, firmenMahnplan, kundenMahnplaene } from "../../stammdaten/index.ts";
import type { Dunning, DunningInput, overdueInvoices } from "../dunning.ts";
import { geltendeMahnungen } from "../mahnstufe.ts";

/* Mahnlauf: welche Rechnung nach dem Plan ihres Kunden (mahnplan.ts in @haben/core) welche Stufe bekommt, und was sie kostet */

export type Ueberfaellige = Awaited<ReturnType<typeof overdueInvoices>>[number];

export interface RechnungImLauf {
  currency: string;
  paymentMethod: (typeof schema.invoices.$inferSelect)["paymentMethod"];
  issueDate: string;
  iban: string;
  /** Adresse, an die OpenBuch die Rechnung zuletzt erfolgreich geschickt hat */
  empfaenger: string | null;
  /** Tag, an dem sie das erste Mal per E-Mail hinausging */
  zugang: string | null;
  kunde: CustomerType;
  plan: GeltenderMahnplan;
  /** Was denselben Kunden, Empfänger und dasselbe Markenprofil hat, geht in einer E-Mail hinaus */
  gruppe: string;
}

/** Festgeschriebene Rechnungen von Kunden im Mahnlauf, deren Fälligkeit vorbei ist oder die einen Ratenplan haben */
export async function rechnungenImLauf(einstellungen: Company["dunning"], today: string, ids?: readonly string[]): Promise<Map<string, RechnungImLauf>> {
  const { invoices: i, contacts: c, mailLog: m, installmentPlans: p } = schema;
  const [firma, kunden] = await Promise.all([firmenMahnplan(), kundenMahnplaene()]);
  const plan = (contactId: string, erinnern: boolean) => geltenderMahnplan(einstellungen, { firma, kunde: kunden.get(contactId) ?? null, erinnern });
  // Ohne Plan der Firma reichen die Kunden mit eigenem Plan oder Schalter
  const eingeschaltet = firma ? undefined : or(eq(c.paymentReminders, true), kunden.size > 0 ? inArray(c.id, [...kunden.keys()]) : undefined);
  const hatRatenplan = exists(
    db
      .select({ id: p.id })
      .from(p)
      .where(and(eq(p.invoiceId, i.id), isNull(p.liftedOn))),
  );
  const rows = await db
    .select({
      id: i.id,
      contactId: c.id,
      erinnern: c.paymentReminders,
      kundenart: c.kundenart,
      currency: i.currency,
      paymentMethod: i.paymentMethod,
      issueDate: i.issueDate,
      iban: sql<string>`replace(coalesce(${i.seller} ->> 'iban', ''), ' ', '')`,
      profil: sql<string | null>`${i.seller} -> 'profil' ->> 'id'`,
      empfaenger: sql<string | null>`(select ${m.recipient} from ${m} where ${m.invoiceId} = ${i.id} and ${m.kind} = 'rechnung' and ${m.ok}
        order by ${m.createdAt} desc limit 1)`,
      zugang: sql<string | null>`(select (min(${m.createdAt}) at time zone 'Europe/Berlin')::date::text from ${m}
        where ${m.invoiceId} = ${i.id} and ${m.kind} = 'rechnung' and ${m.ok})`,
    })
    .from(i)
    .innerJoin(c, eq(c.id, heutigerKontakt(i.id, i.contactId)))
    .where(
      and(eingeschaltet, eq(i.status, "final"), eq(i.kind, "rechnung"), or(lt(i.dueDate, today), hatRatenplan), ids ? inArray(i.id, [...ids]) : undefined),
    );
  return new Map(
    rows.flatMap(({ id, contactId, erinnern, kundenart, profil, ...rest }) => {
      const geltend = plan(contactId, erinnern);
      if (!imMahnlauf(geltend)) return [];
      const gruppe = [contactId, rest.empfaenger ?? "", profil ?? ""].join(" ");
      return [[id, { ...rest, kunde: mahnKundenart(kundenart), plan: geltend, gruppe }] as const];
    }),
  );
}

export interface Versuch {
  gesendet: boolean;
  /** Grund des letzten gescheiterten Versuchs */
  fehler: string;
  am: Date;
}

/** Versand je Mahnung laut Protokoll; ohne Eintrag fehlt sie */
export async function versandStand(dunningIds: readonly string[]): Promise<Map<string, Versuch>> {
  const m = schema.mailLog;
  if (dunningIds.length === 0) return new Map();
  const rows = await db
    .select({ dunningId: m.dunningId, ok: m.ok, error: m.error, am: m.createdAt })
    .from(m)
    .where(and(inArray(m.dunningId, [...dunningIds]), eq(m.kind, "mahnung")))
    .orderBy(desc(m.createdAt));
  const gesendet = new Set(rows.filter((r) => r.ok).map((r) => r.dunningId));
  const stand = new Map<string, Versuch>();
  for (const { dunningId, error, am } of rows) {
    if (dunningId && !stand.has(dunningId)) stand.set(dunningId, { gesendet: gesendet.has(dunningId), fehler: error ?? "", am });
  }
  return stand;
}

/** Was für eine Rechnung ansteht: eine neue Mahnung nach Plan oder eine freigegebene, die noch nicht hinausging */
export interface Anstehend {
  level: DunningLevel;
  schritt: Mahnschritt;
  /** Schon erstellt, aber noch nicht erfolgreich gesendet */
  dunning: Dunning | null;
}

export function anstehend(r: Ueberfaellige, { plan }: RechnungImLauf, versand: ReadonlyMap<string, Versuch>, today: string): Anstehend | null {
  const letzte = r.lastDunning;
  // Eine freigegebene, die nie hinausging, bleibt sichtbar, bis die nächste Stufe erstellt ist
  const offen = letzte?.prepared && !versand.get(letzte.id)?.gesendet ? letzte : null;
  // Auf die letzte Mahnung folgt keine weitere aus dem Lauf
  if (!offen && r.highestLevel >= 3) return null;
  const level = (offen?.level ?? r.nextLevel) as DunningLevel;
  const schritt = plan.stufen[level];
  if (schritt.modus === "aus") return null;
  if (offen) return { level, schritt, dunning: offen };
  const letzteFrist = letzte?.dueDate ?? r.importedDunning?.dueDate ?? null;
  return stufeFaellig(level, schritt, { faellig: r.dueDate, letzteFrist }, today) ? { level, schritt, dunning: null } : null;
}

export type Mahneingabe = Pick<DunningInput, "level" | "dueDate" | "fee" | "flatFee" | "interest" | "verzugSeit">;

/** Stufe, Frist und Kosten der Mahnung; Kosten und Zinsen nur, wenn der Kunde schon im Verzug ist (§ 286, § 288 BGB) */
export function mahneingabe(
  r: Ueberfaellige,
  { zugang, kunde, plan }: RechnungImLauf,
  { level, schritt }: Anstehend,
  {
    mahnungen,
    versand,
    bundesland,
    today,
  }: { mahnungen: readonly Dunning[]; versand: ReadonlyMap<string, Versuch>; bundesland: Company["bundesland"]; today: string },
): Mahneingabe {
  const angekommen = geltendeMahnungen(
    r,
    mahnungen.filter((m) => m.invoiceId === r.id),
  ).filter((m) => versand.get(m.id)?.gesendet);
  const ersteFrist = [...angekommen.map((m) => m.dueDate), ...(r.importedDunning?.dueDate ? [r.importedDunning.dueDate] : [])].toSorted()[0] ?? null;
  const verzugSeit = letzterTagVorVerzug({ faellig: r.dueDate, zugang, kunde, verzug: plan.verzug, ersteFrist, bundesland });
  const imVerzug = verzugSeit !== null && daysOverdue(verzugSeit, today) > 0;
  return {
    level,
    dueDate: addDays(today, schritt.frist),
    fee: imVerzug ? schritt.gebuehr : 0,
    flatFee: imVerzug && schritt.pauschale && kunde === "geschaeftskunde",
    interest: imVerzug && schritt.zinsen ? kunde : null,
    ...(verzugSeit ? { verzugSeit } : {}),
  };
}

/** Beträge wie auf der Mahnung (dunningDocument) */
export function mahnbetraege(r: Ueberfaellige, eingabe: Mahneingabe, baseRate: number | null, today: string): DunningAmounts {
  return dunningAmounts({
    open: r.faellig.betrag,
    dueDate: eingabe.verzugSeit ?? r.dueDate,
    ...(r.faellig.raten ? { raten: r.faellig.raten } : {}),
    date: today,
    fee: eingabe.fee,
    flatFee: eingabe.flatFee,
    interestRate: eingabe.interest && baseRate !== null ? baseRate + DEFAULT_INTEREST_MARKUP[eingabe.interest] : null,
  });
}

/** Was nur bei einer Stufe aus dem Plan dagegen spricht, zusätzlich zu erinnerungHindernis */
export function stufenHindernis(
  r: Ueberfaellige,
  { dunning }: Anstehend,
  eingabe: Mahneingabe,
  versand: ReadonlyMap<string, Versuch>,
  baseRate: number | null,
) {
  const vorige = dunning ? null : r.lastDunning;
  if (vorige && !versand.get(vorige.id)?.gesendet) {
    const label = DUNNING_LEVELS[vorige.level as DunningLevel].label;
    return `${label} vom ${datumDeutsch(vorige.date)}: OpenBuch hat sie nicht per E-Mail gesendet. Ging sie per Post hinaus, erstelle die nächste Stufe von Hand.`;
  }
  if (eingabe.interest && baseRate === null) return "Für Verzugszinsen fehlt der Basiszinssatz in den Firmendaten unter Mahnwesen.";
  return null;
}
