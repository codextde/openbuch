import { germanDay } from "@haben/core";
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, type Db, schema, type Tx } from "../../../db/index.ts";
import { mitarbeiterZugang as zugang } from "../../../db/openbuch/mitarbeiter-zugang.ts";
import { ausdruckQuelle, lstbMitarbeiter, uebermittelt } from "../bescheinigung-stand.ts";
import { lstbAusdruck } from "../bescheinigung.ts";
import { abrechnungDatei } from "../lohnkonto.ts";
import { meldebescheinigungen, meldebescheinigungPdf } from "./meldebescheinigung.ts";

/*
 * „Meine Unterlagen“: Jede Abfrage beginnt beim angemeldeten Konto und seinem Mitarbeiter, nie bei einer Kennung aus der Anfrage. Zu
 * sehen ist nur Fertiges: festgeschriebene Abrechnungen, übermittelte Bescheinigungen und abgegebene Meldungen, keine Entwürfe.
 */

/** Der Mitarbeiter, dessen Unterlagen das Konto heute sieht; null ohne Verbindung oder nach ihrem Ende */
async function eigener(userId: string, heute: string): Promise<{ employeeId: string; bis: string | null } | null> {
  const [zeile] = await db
    .select({ employeeId: zugang.employeeId, bis: zugang.bis })
    .from(zugang)
    .where(and(eq(zugang.id, userId), or(isNull(zugang.bis), gte(zugang.bis, heute))));
  return zeile ?? null;
}

/** Konten, die heute die Unterlagen eines Mitarbeiters sehen */
export const verbundeneZugaenge = (heute: string, q: Db | Tx = db) =>
  q
    .select({ userId: zugang.id, employeeId: zugang.employeeId, angelegtAm: zugang.angelegtAm })
    .from(zugang)
    .where(or(isNull(zugang.bis), gte(zugang.bis, heute)));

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
  const [[person], abrechnungen, bescheinigungen, meldungen] = await Promise.all([
    db.select({ vorname: employees.vorname, nachname: employees.nachname }).from(employees).where(eq(employees.id, employeeId)),
    db
      .select({ id: p.id, year: p.year, month: p.month, zahltag: p.zahltag, auszahlung: p.auszahlung, storniert: sql<boolean>`${storno.id} is not null` })
      .from(p)
      .leftJoin(storno, eq(storno.payslipId, p.id))
      .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt)))
      .orderBy(desc(p.year), desc(p.month), desc(p.lockedAt)),
    uebermittelteJahre(employeeId),
    meldebescheinigungen([employeeId]),
  ]);
  return {
    name: `${person!.vorname} ${person!.nachname}`,
    bis,
    abrechnungen,
    bescheinigungen,
    meldungen: meldungen
      .filter((m) => !m.ersetzt)
      .map(({ id, titel, datum }) => ({ id, titel, datum }))
      .reverse(),
  };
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

/** Bescheinigung über eine eigene Meldung zur Sozialversicherung */
export async function meineMeldung(userId: string, id: string, heute: string) {
  const mein = await eigener(userId, heute);
  const datei = mein && (await meldebescheinigungen([mein.employeeId])).some((m) => m.id === id) ? await meldebescheinigungPdf(id, heute) : null;
  return datei && datei.employeeId === mein?.employeeId ? datei : null;
}

/** Was seit einem Zeitpunkt unter „Meine Unterlagen“ dazukam, das Älteste zuerst; vor der Verbindung Vorhandenes zählt nicht */
export async function neueUnterlagen(seit: Date, q: Db | Tx = db): Promise<{ userId: string; id: string }[]> {
  const zugaenge = await verbundeneZugaenge(germanDay(new Date()), q);
  if (zugaenge.length === 0) return [];
  const ids = zugaenge.map(({ employeeId }) => employeeId);
  const [abrechnungen, bescheinigungen, meldungen] = await Promise.all([
    q
      .select({ id: p.id, employeeId: p.employeeId, am: p.lockedAt })
      .from(p)
      .leftJoin(storno, eq(storno.payslipId, p.id))
      .where(and(inArray(p.employeeId, ids), gte(p.lockedAt, seit), isNull(storno.id))),
    q
      .select({ id: s.id, employeeId: s.employeeId, am: s.createdAt, kind: s.kind, ok: s.ok })
      .from(s)
      .where(and(inArray(s.employeeId, ids), gte(s.createdAt, seit))),
    meldebescheinigungen(ids, q),
  ]);
  const neue = [
    ...abrechnungen,
    ...bescheinigungen.filter(uebermittelt),
    ...meldungen.filter((m) => !m.ersetzt).map(({ id, employeeId, vermerktAm: am }) => ({ id, employeeId, am })),
  ].flatMap(({ id, employeeId, am }) => (am && am >= seit ? [{ id, employeeId, am }] : []));
  return zugaenge
    .flatMap(({ userId, employeeId, angelegtAm }) =>
      neue.filter((n) => n.employeeId === employeeId && n.am > angelegtAm).map(({ id, am }) => ({ userId, id, am })),
    )
    .sort((a, b) => a.am.getTime() - b.am.getTime() || a.id.localeCompare(b.id))
    .map(({ userId, id }) => ({ userId, id }));
}
