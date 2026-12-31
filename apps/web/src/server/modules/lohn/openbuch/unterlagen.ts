import { and, desc, eq, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "../../../db/index.ts";
import { mitarbeiterZugang as zugang } from "../../../db/openbuch/mitarbeiter-zugang.ts";
import { ausdruckQuelle, lstbMitarbeiter, uebermittelt } from "../bescheinigung-stand.ts";
import { lstbAusdruck } from "../bescheinigung.ts";
import { abrechnungDatei } from "../lohnkonto.ts";

/*
 * „Meine Unterlagen“: Jede Abfrage beginnt beim angemeldeten Konto und seinem Mitarbeiter, nie bei einer Kennung aus der Anfrage. Zu
 * sehen ist nur Fertiges: festgeschriebene Abrechnungen und übermittelte Bescheinigungen, keine Entwürfe.
 */

/** Der Mitarbeiter, dessen Unterlagen das Konto heute sieht; null ohne Verbindung oder nach ihrem Ende */
async function eigener(userId: string, heute: string): Promise<{ employeeId: string; bis: string | null } | null> {
  const [zeile] = await db
    .select({ employeeId: zugang.employeeId, bis: zugang.bis })
    .from(zugang)
    .where(and(eq(zugang.id, userId), or(isNull(zugang.bis), gte(zugang.bis, heute))));
  return zeile ?? null;
}

/** Für die Navigation */
export const hatEigeneUnterlagen = async (userId: string, heute: string): Promise<boolean> => (await eigener(userId, heute)) !== null;

const { payslips: p, payslipCancellations: storno, lstbSubmissions: s, employees } = schema;

/** Jahre, für die eine Bescheinigung ans Finanzamt ging */
const uebermittelteJahre = async (employeeId: string): Promise<number[]> => {
  const zeilen = await db.select({ year: s.year, kind: s.kind, ok: s.ok }).from(s).where(eq(s.employeeId, employeeId)).orderBy(desc(s.year));
  return [...new Set(zeilen.filter(uebermittelt).map(({ year }) => year))];
};

export async function meineUnterlagen(userId: string, heute: string) {
  const mein = await eigener(userId, heute);
  if (!mein) return null;
  const { employeeId, bis } = mein;
  const [[person], abrechnungen, bescheinigungen] = await Promise.all([
    db.select({ vorname: employees.vorname, nachname: employees.nachname }).from(employees).where(eq(employees.id, employeeId)),
    db
      .select({ id: p.id, year: p.year, month: p.month, zahltag: p.zahltag, auszahlung: p.auszahlung, storniert: sql<boolean>`${storno.id} is not null` })
      .from(p)
      .leftJoin(storno, eq(storno.payslipId, p.id))
      .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt)))
      .orderBy(desc(p.year), desc(p.month), desc(p.lockedAt)),
    uebermittelteJahre(employeeId),
  ]);
  return { name: `${person!.vorname} ${person!.nachname}`, bis, abrechnungen, bescheinigungen };
}

/** PDF einer eigenen, festgeschriebenen Abrechnung; für jede andere null, auch wenn es sie gibt */
export async function meineAbrechnung(userId: string, id: string, heute: string) {
  const mein = await eigener(userId, heute);
  if (!mein) return null;
  const [zeile] = await db
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.id, id), eq(p.employeeId, mein.employeeId), isNotNull(p.lockedAt)));
  return zeile ? abrechnungDatei(zeile.id, heute) : null;
}

/** Ausdruck der eigenen, übermittelten Lohnsteuerbescheinigung */
export async function meineBescheinigung(userId: string, jahr: number, heute: string) {
  const mein = await eigener(userId, heute);
  if (!mein || !(await uebermittelteJahre(mein.employeeId)).includes(jahr)) return null;
  const stand = (await lstbMitarbeiter(jahr, heute)).find(({ id }) => id === mein.employeeId);
  return stand && ausdruckQuelle(stand)?.uebermittlung ? lstbAusdruck(mein.employeeId, jahr, heute) : null;
}
