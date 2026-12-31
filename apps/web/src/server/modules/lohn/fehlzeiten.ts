import type { Fehlzeit } from "@haben/core";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Db, Tx } from "../../db/index.ts";
import { abwesenheiten } from "../../db/openbuch/abwesenheiten.ts";
import { lohnangaben } from "../../db/openbuch/lohnbezuege.ts";
import { svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import type { Employee } from "./lohndaten.ts";

/* Zeiten ohne Lohn aus den Anlässen im SV-Meldeportal; Abwesenheiten legen sie dort an (abwesenheit-anlaesse.ts) */

const OHNE_LOHN = ["leistung", "elternzeit", "dienst", "unbezahlt"] as const;
type Anlass = Pick<typeof svAnlaesse.$inferSelect, "art" | "von" | "bis" | "angaben">;

/** Der Anlass als Zeit ohne Lohn; wer in der Elternzeit arbeitet, wird weiter bezahlt */
export const alsFehlzeit = ({ art, von, bis, angaben }: Anlass): Fehlzeit[] =>
  (OHNE_LOHN as readonly string[]).includes(art) && !angaben.arbeitet ? [{ art: art as Fehlzeit["art"], von, bis }] : [];

/** Anlässe ohne Lohn je Mitarbeiter */
export async function ladeFehlzeiten(q: Db | Tx, ids: readonly string[]): Promise<Map<string, Fehlzeit[]>> {
  const a = svAnlaesse;
  const zeilen =
    ids.length === 0
      ? []
      : await q
          .select()
          .from(a)
          .where(and(inArray(a.employeeId, [...ids]), inArray(a.art, [...OHNE_LOHN])));
  const zeiten = new Map<string, Fehlzeit[]>();
  for (const z of zeilen) zeiten.set(z.employeeId, [...(zeiten.get(z.employeeId) ?? []), ...alsFehlzeit(z)]);
  return zeiten;
}

/** Erste Tage der Schutzfristen, für die ein Zuschuss zum Mutterschaftsgeld in den Bezügen steht, je Mitarbeiter */
export async function schutzfristenMitZuschuss(q: Db | Tx, ids: readonly string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const [a, l] = [abwesenheiten, lohnangaben];
  const zeilen = await q
    .selectDistinct({ id: a.employeeId, von: a.von })
    .from(a)
    .innerJoin(l, and(eq(l.employeeId, a.employeeId), eq(l.lohnart, "mutterschaftszuschuss"), gte(l.von, sql`date_trunc('month', ${a.von})`)))
    .where(and(inArray(a.employeeId, [...ids]), eq(a.art, "mutterschutz"), or(isNull(a.bis), lte(l.von, a.bis))));
  return new Map(ids.flatMap((id) => (zeilen.some((z) => z.id === id) ? [[id, zeilen.filter((z) => z.id === id).map((z) => z.von)] as const] : [])));
}

/** Zeiten ohne Lohn, für die das Lohnkonto den Großbuchstaben U verlangt */
export const zeitenMitU = (e: Pick<Employee, "fehlzeiten" | "mitZuschuss">): Fehlzeit[] =>
  (e.fehlzeiten ?? []).filter((f) => !(f.art === "leistung" && e.mitZuschuss?.includes(f.von)));

export const fehlzeitenVon = async (q: Db | Tx, id: string): Promise<Fehlzeit[]> => (await ladeFehlzeiten(q, [id])).get(id) ?? [];
