import {
  addDays,
  type CustomerType,
  daysOverdue,
  DUNNING_LEVELS,
  type DunningAmounts,
  type DunningLevel,
  datumDeutsch,
  geltenderMahnplan,
  type GeltenderMahnplan,
  imMahnlauf,
  type Kundenart,
  letzterTagVorVerzug,
  mahnbetraegeMitSaetzen,
  mahnKundenart,
  type Mahnplan,
  type Mahnschritt,
  stufeFaellig,
  verzugszinssaetze,
} from "@haben/core";
import { and, eq, exists, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { heutigerKontakt } from "../../../db/openbuch/kontakte.ts";
import { type Company, firmenMahnplan, kundenMahnplaene } from "../../stammdaten/index.ts";
import type { Dunning, DunningInput, overdueInvoices } from "../dunning.ts";
import { erinnerungsAdresse } from "../mahnanschrift.ts";
import { empfaengerAus, kontaktwegeSpalten } from "../mail-empfaenger.ts";
import type { Rechnungskopf } from "../mail-werte.ts";
import { geltendeMahnungen } from "../mahnstufe.ts";
import type { Versuch } from "./mahnversand.ts";

/* Mahnlauf: welche Rechnung nach dem Plan ihres Kunden (mahnplan.ts in @haben/core) welche Stufe bekommt, und was sie kostet */

export type Ueberfaellige = Awaited<ReturnType<typeof overdueInvoices>>[number];

export interface RechnungImLauf {
  currency: string;
  paymentMethod: (typeof schema.invoices.$inferSelect)["paymentMethod"];
  issueDate: string;
  iban: string;
  /** Adresse, an die OpenBuch die Rechnung zuletzt erfolgreich geschickt hat; null = nie */
  gesendetAn: string | null;
  /** Wohin die Mahnung geht: nach den Kontaktwegen des Kunden, nicht nach dem Protokoll; am Sammelkontakt an den Empfänger der Rechnung */
  empfaenger: ReturnType<typeof empfaengerAus>;
  /** Der Empfänger hinter einem Sammelkontakt (#4485), und was an seiner Anschrift oder E-Mail-Adresse fehlt */
  empfaengerName: string | null;
  problem: string | null;
  /** Tag, an dem sie das erste Mal per E-Mail hinausging */
  zugang: string | null;
  /** Hinter einem Sammelkontakt zählt der Empfänger: nur mit eigener USt-IdNr. ein Unternehmen */
  kundenart: Kundenart;
  kunde: CustomerType;
  kontaktId: string;
  profil: string | null;
  /** Was die Platzhalter der E-Mail zusätzlich zur Zeile der Liste brauchen */
  kopf: Pick<Rechnungskopf, "language" | "skonto" | "factoring" | "buyer" | "variant">;
  plan: GeltenderMahnplan;
  /** Was denselben Kunden, Empfänger und dasselbe Markenprofil hat, geht in einer E-Mail hinaus */
  gruppe: string;
}

/** Pläne, wie sie gespeichert sind oder für eine Vorschau gerade im Formular stehen */
export interface Mahnplaene {
  firma: Mahnplan | null;
  kunden: ReadonlyMap<string, Mahnplan>;
}
export const gespeichertePlaene = async (): Promise<Mahnplaene> => {
  const [firma, kunden] = await Promise.all([firmenMahnplan(), kundenMahnplaene()]);
  return { firma, kunden };
};

const kundenartDahinter = (unternehmen: boolean, amKontakt: Kundenart): Kundenart =>
  unternehmen ? "andere" : amKontakt === "privatperson" ? amKontakt : "ungeklaert";

/** Festgeschriebene Rechnungen von Kunden im Mahnlauf, deren Fälligkeit vorbei ist oder die einen Ratenplan haben */
export async function rechnungenImLauf(
  einstellungen: Company["dunning"],
  today: string,
  { firma, kunden }: Mahnplaene,
  ids?: readonly string[],
): Promise<Map<string, RechnungImLauf>> {
  const { invoices: i, contacts: c, mailLog: m, installmentPlans: p } = schema;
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
      externalSource: i.externalSource,
      lexofficeVoucherId: i.lexofficeVoucherId,
      xml: sql<string | null>`case when ${c.isSammelkontakt} or ${i.buyer} -> 'empfaenger' is not null then ${i.xml} end`,
      isSammelkontakt: c.isSammelkontakt,
      ...{ kontaktwege: kontaktwegeSpalten, kopf: { language: i.language, skonto: i.skonto, factoring: i.factoring, buyer: i.buyer, variant: i.variant } },
      gesendetAn: sql<string | null>`(select ${m.recipient} from ${m} where ${m.invoiceId} = ${i.id} and ${m.kind} = 'rechnung' and ${m.ok}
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
    rows.flatMap(({ id, contactId, erinnern, kontaktwege, externalSource, lexofficeVoucherId, xml, isSammelkontakt, kopf, ...rest }) => {
      const geltend = plan(contactId, erinnern);
      if (!imMahnlauf(geltend)) return [];
      const sammel = erinnerungsAdresse({ buyer: kopf.buyer, xml, externalSource, lexofficeVoucherId }, { ...kontaktwege, isSammelkontakt });
      const kundenart = sammel ? kundenartDahinter(sammel.unternehmen, rest.kundenart) : rest.kundenart;
      const empfaenger = sammel ? empfaengerAus({ email: sammel.to }, null, "mahnung") : empfaengerAus(kopf.buyer, kontaktwege, "mahnung");
      // Hinter einem Sammelkontakt sind es mehrere Personen, auch mit derselben Adresse
      const gruppe = [contactId, empfaenger.to, rest.profil ?? "", ...(sammel?.name ? [sammel.name] : [])].join(" ");
      return [
        [
          id,
          {
            ...rest,
            ...{ kontaktId: contactId, empfaenger, empfaengerName: sammel?.name ?? null, problem: sammel?.problem ?? null },
            ...{ kopf: sammel ? { ...kopf, buyer: sammel.buyer } : kopf, kundenart, kunde: mahnKundenart(kundenart), plan: geltend, gruppe },
          },
        ] as const,
      ];
    }),
  );
}

/** Ganz knapp soll die Frist nicht werden, wenn dieselbe Mahnung nach einem gescheiterten Versand doch noch hinausgeht */
const RESTFRIST_TAGE = 7;

/** Was für eine Rechnung ansteht: eine neue Mahnung nach Plan oder eine schon erstellte, die noch nicht hinausging */
export interface Anstehend {
  level: DunningLevel;
  schritt: Mahnschritt;
  /** Schon erstellt, aber nicht nachweislich gesendet */
  dunning: Dunning | null;
  /** Ob `dunning` ankam, weiß OpenBuch nicht */
  ungewiss: boolean;
  /** Letzter Versuch in dieser Stufe, auch an einer Mahnung, die eine neue ersetzt */
  versuch: Versuch | null;
  /** Was schon am bisherigen Mahnen liegt */
  hindernis: string | null;
}

interface Mahnstand {
  mahnungen: readonly Dunning[];
  versand: ReadonlyMap<string, Versuch>;
  today: string;
}

export function anstehend(r: Ueberfaellige, { plan }: RechnungImLauf, { mahnungen, versand, today }: Mahnstand): Anstehend | null {
  const letzte = r.lastDunning;
  // Ob sie ankam, klärt eine Person; bis dahin zählt sie und bleibt sichtbar
  const ungewiss = letzte?.prepared && !versand.get(letzte.id)?.gesendet ? letzte : null;
  // Auf die letzte Mahnung folgt keine weitere aus dem Lauf
  if (!ungewiss && r.highestLevel >= 3) return null;
  const level = (ungewiss?.level ?? r.nextLevel) as DunningLevel;
  const schritt = plan.stufen[level];
  if (schritt.modus === "aus") return null;
  const basis = { level, schritt, ungewiss: false, versuch: null, hindernis: null };
  if (ungewiss) return { ...basis, dunning: ungewiss, ungewiss: true, versuch: versand.get(ungewiss.id) ?? null };

  const gescheitert = mahnungen.find((d) => d.invoiceId === r.id && d.nieGesendet && !d.withdrawnAt && d.level === level && (!r.raten || d.date > r.dueDate));
  const versuch = (gescheitert && versand.get(gescheitert.id)) ?? null;
  // Dieselbe Mahnung geht noch einmal hinaus, solange Betrag und Frist stimmen; sonst entsteht eine neue
  if (gescheitert && gescheitert.open === r.faellig.betrag && addDays(today, Math.min(RESTFRIST_TAGE, schritt.frist)) <= gescheitert.dueDate) {
    return { ...basis, dunning: gescheitert, versuch };
  }
  const uebernommen = letzte ? null : r.importedDunning;
  if (level > 1 && uebernommen && !uebernommen.dueDate) {
    const hindernis = `Die übernommene Mahnung vom ${datumDeutsch(uebernommen.date)} nennt keine Zahlungsfrist. Erstelle die nächste Stufe von Hand.`;
    return addDays(uebernommen.date, schritt.tage) <= today ? { ...basis, dunning: null, versuch, hindernis } : null;
  }
  const letzteFrist = letzte?.dueDate ?? uebernommen?.dueDate ?? null;
  return stufeFaellig(level, schritt, { faellig: r.dueDate, letzteFrist }, today) ? { ...basis, dunning: null, versuch } : null;
}

export type Mahneingabe = Pick<DunningInput, "level" | "dueDate" | "fee" | "flatFee" | "interest" | "verzugSeit" | "zinssaetze">;

/** Stufe, Frist und Kosten der Mahnung; Kosten und Zinsen nur, wenn der Kunde schon im Verzug ist (§ 286, § 288 BGB) */
export function mahneingabe(
  r: Ueberfaellige,
  { zugang, kunde, plan }: RechnungImLauf,
  { level, schritt }: Anstehend,
  { mahnungen, versand, firma, today }: Mahnstand & { firma: Pick<Company, "bundesland" | "dunning"> },
): Mahneingabe & { zinsenFehlen: string | null } {
  const angekommen = geltendeMahnungen(
    r,
    mahnungen.filter((m) => m.invoiceId === r.id),
  ).filter((m) => versand.get(m.id)?.gesendet);
  const ersteFrist = [...angekommen.map((m) => m.dueDate), ...(r.importedDunning?.dueDate ? [r.importedDunning.dueDate] : [])].toSorted()[0] ?? null;
  const verzugSeit = letzterTagVorVerzug({ faellig: r.dueDate, zugang, kunde, verzug: plan.verzug, ersteFrist, bundesland: firma.bundesland });
  const imVerzug = verzugSeit !== null && daysOverdue(verzugSeit, today) > 0;
  // Raten verzinsen sich je ab ihrem vereinbarten Termin, die Teile mit Sicherheitseinbehalt ab dem Verzug (verzugsposten)
  const vereinbart = r.faellig.raten?.filter((rate) => !rate.einbehalt).map((rate) => rate.vereinbart);
  const zinsenSeit = vereinbart?.toSorted()[0] ?? verzugSeit;
  const zinsen = imVerzug && schritt.zinsen ? verzugszinssaetze(firma.dunning, kunde, zinsenSeit!, today) : null;
  return {
    level,
    dueDate: addDays(today, schritt.frist),
    fee: imVerzug ? schritt.gebuehr : 0,
    flatFee: imVerzug && schritt.pauschale && kunde === "geschaeftskunde",
    interest: zinsen ? kunde : null,
    ...(verzugSeit ? { verzugSeit } : {}),
    ...(zinsen ? { zinssaetze: zinsen.saetze } : {}),
    zinsenFehlen: zinsen?.fehlt ?? null,
  };
}

/** Beträge wie auf der Mahnung (dunningDocument) */
export const mahnbetraege = (r: Ueberfaellige, eingabe: Mahneingabe, today: string): DunningAmounts =>
  mahnbetraegeMitSaetzen(
    {
      open: r.faellig.betrag,
      dueDate: eingabe.verzugSeit ?? r.dueDate,
      ...(r.faellig.raten ? { raten: r.faellig.raten } : {}),
      date: today,
      fee: eingabe.fee,
      flatFee: eingabe.flatFee,
    },
    eingabe.zinssaetze ?? [],
  );

const stufeVom = ({ level, date }: Pick<Dunning, "level" | "date">) => `${DUNNING_LEVELS[level as DunningLevel].label} vom ${datumDeutsch(date)}`;
const NACHSEHEN = "Sieh im Postfach unter „Gesendet“ nach: Ging sie hinaus, erstelle die nächste Stufe von Hand, sonst nimm sie zurück.";

/** Warum eine schon erstellte, deren Versand ungewiss ist, auch nach dem Nachsehen nicht mehr erneut hinausgeht */
function ueberholt({ dunning, ungewiss }: Anstehend, open: number, today: string): string | null {
  if (!dunning || !ungewiss) return null;
  // Am letzten Tag ihrer Frist käme sie zu spät
  if (dunning.dueDate <= today) return `Ob die ${stufeVom(dunning)} ankam, ist ungewiss, und ihre Frist ist um. ${NACHSEHEN}`;
  if (dunning.open !== open) return `Ob die ${stufeVom(dunning)} ankam, ist ungewiss, und der offene Betrag ist ein anderer. ${NACHSEHEN}`;
  return null;
}

/** Was nur bei einer Stufe aus dem Plan dagegen spricht, zusätzlich zu erinnerungHindernis */
export function stufenHindernis(
  r: Ueberfaellige,
  { empfaenger }: RechnungImLauf,
  a: Anstehend,
  { zinsenFehlen }: { zinsenFehlen: string | null },
  { versand, today }: Pick<Mahnstand, "versand" | "today">,
): string | null {
  const vorige = a.dunning ? null : r.lastDunning;
  if (vorige && !versand.get(vorige.id)?.gesendet) {
    return `${stufeVom(vorige)}: OpenBuch hat sie nicht per E-Mail gesendet. Ging sie per Post hinaus, erstelle die nächste Stufe von Hand.`;
  }
  if (!empfaenger.to) return "Am Kontakt steht keine E-Mail-Adresse, an die eine Mahnung gehen kann. Trag dort eine ein oder mahne von Hand.";
  return a.hindernis ?? ueberholt(a, r.faellig.betrag, today) ?? (a.dunning ? null : zinsenFehlen);
}
