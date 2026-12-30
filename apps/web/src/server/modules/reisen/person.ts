import { type Cents, type Reisender, reisenderErlaubt, type SchonAbgerechnet } from "@haben/core";
import { and, between, eq, isNotNull, isNull, ne, notExists, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { reisen, reiseStornos } from "../../db/openbuch/reisen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { type Company, listGbrPartners } from "../stammdaten/index.ts";
import type { ReiseAngaben } from "./eingabe.ts";
import { ReisenError } from "./fehler.ts";

/* Wer reist, und was für dieselbe Person an denselben Tagen schon abgerechnet ist */

export interface Person {
  name: string;
  employeeId: string | null;
  gbrPartnerNumber: number | null;
}

/** Ohne das Recht „Lohn“ gibt es die Reisen der Beschäftigten nicht */
export const reiseSichtbar = (reisender: Reisender): boolean => sichtDerAnfrage()(reisender === "mitarbeiter" ? "lohn" : "buchhaltung");

export async function personLaden(
  q: Db | Tx,
  a: Pick<ReiseAngaben, "reisender" | "employeeId" | "gbrPartnerNumber" | "name">,
  firma: Company,
): Promise<Person> {
  if (!reisenderErlaubt(a.reisender, firma.rechtsform)) throw new ReisenError("Diese Person passt nicht zur Rechtsform der Firma.");
  if (a.reisender === "mitarbeiter") {
    const e = schema.employees;
    const [person] = a.employeeId ? await q.select({ vorname: e.vorname, nachname: e.nachname }).from(e).where(eq(e.id, a.employeeId)) : [];
    if (!person) throw new ReisenError("Wähle, wer gereist ist.");
    return { name: `${person.vorname} ${person.nachname}`.trim(), employeeId: a.employeeId, gbrPartnerNumber: null };
  }
  if (firma.rechtsform === "gbr") {
    const partner = (await listGbrPartners(q)).find((p) => p.number === a.gbrPartnerNumber);
    if (!partner) throw new ReisenError("Wähle, welcher Gesellschafter gereist ist.");
    return { name: partner.name, employeeId: null, gbrPartnerNumber: partner.number };
  }
  if (!a.name) throw new ReisenError("Der Name der reisenden Person fehlt.");
  return { name: a.name, employeeId: null, gbrPartnerNumber: null };
}

const r = reisen;

/** Gebucht und nicht storniert */
export const gilt = and(
  isNotNull(r.gebuchtAt),
  notExists(
    db
      .select({ id: reiseStornos.id })
      .from(reiseStornos)
      .where(eq(reiseStornos.reiseId, sql`${r.id}`)),
  ),
);

const dieselbe = ({ employeeId, gbrPartnerNumber, name }: Person) =>
  employeeId
    ? eq(r.employeeId, employeeId)
    : gbrPartnerNumber
      ? eq(r.gbrPartnerNumber, gbrPartnerNumber)
      : and(ne(r.reisender, "mitarbeiter"), eq(r.name, name));

type Tagessatz = { datum: string; satz: Cents; betrag: Cents };

/** Einzeln gebuchte Verpflegungspauschalen des Inhabers, bei einer GbR die desselben Gesellschafters */
function einzelnePauschalen(q: Db | Tx, person: Person, { beginn, ende }: { beginn: string; ende: string }): Promise<Tagessatz[]> {
  const p = schema.pauschalen;
  const e = schema.journalEntries;
  return q
    .select({ datum: p.date, satz: p.amount, betrag: p.amount })
    .from(p)
    .innerJoin(e, eq(e.id, p.journalEntryId))
    .where(
      and(
        ...[eq(p.art, "verpflegung"), isNull(p.reversesId), between(p.date, beginn, ende)],
        sql`not exists (select 1 from pauschalen r where r.reverses_id = ${p.id})`,
        person.gbrPartnerNumber === null ? isNull(e.gbrPartnerNumber) : eq(e.gbrPartnerNumber, person.gbrPartnerNumber),
      ),
    );
}

/** Verpflegung derselben Person an diesen Tagen aus anderen gebuchten Reisen und aus einzeln gebuchten Pauschalen */
export async function schonAbgerechnet(
  q: Db | Tx,
  person: Person & { reisender: Reisender },
  zeitraum: { id: string; beginn: string; ende: string },
): Promise<SchonAbgerechnet> {
  const { id, beginn, ende } = zeitraum;
  const rows = await q
    .select({ abrechnung: r.abrechnung })
    .from(r)
    .where(and(gilt, dieselbe(person), ne(r.id, id), sql`${r.beginn} <= ${ende}`, sql`${r.ende} >= ${beginn}`));
  const einzeln = person.reisender === "inhaber" ? await einzelnePauschalen(q, person, zeitraum) : [];
  const tage: Tagessatz[] = [...rows.flatMap((x) => x.abrechnung.tage).filter((t) => t.satz > 0), ...einzeln];
  return tage.reduce((map, t) => {
    const bisher = map.get(t.datum);
    // Eine dritte Reise am selben Tag sieht die Kürzungen und Beträge der beiden davor zusammen
    return map.set(t.datum, bisher ? { satz: Math.max(bisher.satz, t.satz), betrag: bisher.betrag + t.betrag } : { satz: t.satz, betrag: t.betrag });
  }, new Map<string, { satz: Cents; betrag: Cents }>());
}

/** Beginn und Ende früherer gebuchter Reisen derselben Person an dasselbe Ziel, neueste zuerst */
export async function fruehereAmZiel(
  q: Db | Tx,
  person: Person,
  { ziel, beginn }: { ziel: string; beginn: string },
): Promise<{ beginn: string; ende: string }[]> {
  if (!ziel) return [];
  return q
    .select({ beginn: r.beginn, ende: r.ende })
    .from(r)
    .where(and(gilt, dieselbe(person), sql`lower(${r.ziel}) = lower(${ziel})`, sql`${r.ende} < ${beginn}`))
    .orderBy(sql`${r.ende} desc`)
    .limit(200);
}
