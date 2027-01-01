import { type Cents, isPersonengesellschaft, type Reisender, reisenderErlaubt, type SchonAbgerechnet } from "@haben/core";
import { and, between, eq, isNotNull, isNull, ne, notExists, sql, type SQLWrapper } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../db/index.ts";
import { reisen, reiseStornos } from "../../db/openbuch/reisen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { type Company, gesellschafterListe } from "../stammdaten/index.ts";
import type { ReiseAngaben } from "./eingabe.ts";
import { ReisenError } from "./fehler.ts";

/* Wer reist, und was für dieselbe Person an denselben Tagen schon abgerechnet ist */

export interface Person {
  name: string;
  employeeId: string | null;
  gbrPartnerNumber: number | null;
}

/** Für eine beteiligte Gesellschaft, etwa die Komplementär-GmbH, reist ihre Geschäftsführung; deren Kosten trägt zuerst jene Gesellschaft */
export const reisendeGesellschafter = async (q: Db | Tx = db) =>
  (await gesellschafterListe(q)).filter((p) => p.person === "natuerlich").map(({ number, name }) => ({ number, name }));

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
  if (isPersonengesellschaft(firma.rechtsform)) {
    const partner = (await reisendeGesellschafter(q)).find((p) => p.number === a.gbrPartnerNumber);
    if (!partner) throw new ReisenError("Wähle, welcher Gesellschafter gereist ist.");
    return { name: partner.name, employeeId: null, gbrPartnerNumber: partner.number };
  }
  if (!a.name) throw new ReisenError("Der Name der reisenden Person fehlt.");
  return { name: a.name, employeeId: null, gbrPartnerNumber: null };
}

const r = reisen;

/** Gebucht und nicht storniert */
export const gilt = () =>
  and(
    isNotNull(r.gebuchtAt),
    notExists(
      db
        .select({ id: reiseStornos.id })
        .from(reiseStornos)
        .where(eq(reiseStornos.reiseId, sql`${r.id}`)),
    ),
  );

type Reisende = Person & { reisender: Reisender };

const ohneSchreibweise = (name: SQLWrapper | string) => sql`lower(regexp_replace(btrim(${name}), '\\s+', ' ', 'g'))`;

/** Der Inhaber eines Einzelunternehmens ist immer dieselbe Person, wie auch immer sein Name geschrieben ist; Gesellschafter gibt es mehrere */
const dieselbe = ({ reisender, employeeId, gbrPartnerNumber, name }: Reisende) => {
  if (employeeId) return eq(r.employeeId, employeeId);
  if (gbrPartnerNumber) return eq(r.gbrPartnerNumber, gbrPartnerNumber);
  return and(
    eq(r.reisender, reisender),
    isNull(r.gbrPartnerNumber),
    reisender === "inhaber" ? undefined : eq(ohneSchreibweise(r.name), ohneSchreibweise(name)),
  );
};

type Tagessatz = { datum: string; satz: Cents; kuerzung: Cents; betrag: Cents };

/** Einzeln gebuchte Verpflegungspauschalen des Inhabers, bei einer GbR die desselben Gesellschafters */
function einzelnePauschalen(q: Db | Tx, person: Person, { beginn, ende }: { beginn: string; ende: string }): Promise<Tagessatz[]> {
  const p = schema.pauschalen;
  const e = schema.journalEntries;
  return q
    .select({ datum: p.date, satz: p.amount, kuerzung: sql`0`.mapWith(Number), betrag: p.amount })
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
export async function schonAbgerechnet(q: Db | Tx, person: Reisende, zeitraum: { id: string; beginn: string; ende: string }): Promise<SchonAbgerechnet> {
  const { id, beginn, ende } = zeitraum;
  const rows = await q
    .select({ abrechnung: r.abrechnung })
    .from(r)
    .where(and(gilt(), dieselbe(person), ne(r.id, id), sql`${r.beginn} <= ${ende}`, sql`${r.ende} >= ${beginn}`));
  const einzeln = person.reisender === "inhaber" ? await einzelnePauschalen(q, person, zeitraum) : [];
  const tage: Tagessatz[] = [...rows.flatMap((x) => x.abrechnung.tage).filter((t) => t.satz > 0), ...einzeln];
  return tage.reduce((map, { datum, satz, kuerzung, betrag }) => {
    const bisher = map.get(datum) ?? { satz: 0, kuerzung: 0, betrag: 0 };
    // Eine dritte Reise am selben Tag sieht die Kürzungen und Beträge der beiden davor zusammen
    return map.set(datum, { satz: Math.max(bisher.satz, satz), kuerzung: bisher.kuerzung + kuerzung, betrag: bisher.betrag + betrag });
  }, new Map<string, Omit<Tagessatz, "datum">>());
}

/** Beginn und Ende früherer gebuchter Reisen derselben Person an dasselbe Ziel, neueste zuerst */
export async function fruehereAmZiel(
  q: Db | Tx,
  person: Reisende,
  { ziel, beginn }: { ziel: string; beginn: string },
): Promise<{ beginn: string; ende: string }[]> {
  if (!ziel) return [];
  return q
    .select({ beginn: r.beginn, ende: r.ende })
    .from(r)
    .where(and(gilt(), dieselbe(person), sql`lower(${r.ziel}) = lower(${ziel})`, sql`${r.ende} < ${beginn}`))
    .orderBy(sql`${r.ende} desc`)
    .limit(200);
}
